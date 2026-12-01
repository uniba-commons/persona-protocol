require 'json'
require 'uri'
require 'digest'
require 'base64'
require 'securerandom'

module Persona
  module Oidc
    # The identity-endpoint verifier (docs/spec P-16): for providers that issue
    # no OpenID Connect id_token, or whose id_token subject is not the stable
    # account identifier. A confidential client
    # exchanges the code at the token endpoint, presents the access token to
    # the provider's identity endpoint, and takes the subject from the stable
    # account identifier in the answer. Both calls go over TLS; the access
    # token never leaves #verify. Mirrors the TypeScript
    # createOAuth2VerifierProvider (packages/server-core/src/oauth2_verifier.ts).
    class OAuth2Verifier
      # A stable account identifier as a string: a non-empty string, or a
      # non-negative integer within the range every JSON consumer reads exactly.
      def self.stable_id(value)
        case value
        when String then value.empty? ? nil : value
        when Integer then value >= 0 && value <= 9_007_199_254_740_991 ? value.to_s : nil
        end
      end

      READ_TOP_LEVEL_ID = lambda do |body|
        subject = body.is_a?(Hash) ? stable_id(body['id']) : nil
        subject && { subject: subject }
      end

      # uniba/auth's /api/v0/me: the member id (`mem_…`) is the subject; only
      # the ids of the member's teams are kept, as of the link.
      READ_UNIBA_MEMBER = lambda do |body|
        next nil unless body.is_a?(Hash)

        id = body['id']
        next nil unless id.is_a?(String) && id.start_with?('mem_')

        teams = body['teams']
        next nil unless teams.is_a?(Array)

        team_ids = teams.map { |t| t.is_a?(Hash) ? t['id'] : nil }
        next nil unless team_ids.all? { |t| t.is_a?(String) && !t.empty? }

        { subject: id, attributes: { teams: team_ids } }
      end

      UNIBA_AUTH = {
        production: {
          authorization_endpoint: 'https://auth.uniba.jp/authorize',
          token_endpoint: 'https://id.uniba.jp/v1/oauth2/token',
          identity_endpoint: 'https://auth.uniba.jp/api/v0/me',
        },
        staging: {
          authorization_endpoint: 'https://auth-stg.uniba.jp/authorize',
          token_endpoint: 'https://id-stg.uniba.jp/v1/oauth2/token',
          identity_endpoint: 'https://auth-stg.uniba.jp/api/v0/me',
        },
      }.freeze

      attr_reader :name

      def initialize(
        name:, authorization_endpoint:, token_endpoint:, identity_endpoint:,
        client_id:, client_secret:, redirect_uri:,
        scope: nil, pkce: true, authorize_params: {}, identity_headers: {},
        read_identity: READ_TOP_LEVEL_ID, http: NetHttpClient.new
      )
        require_https!('token_endpoint', token_endpoint)
        require_https!('identity_endpoint', identity_endpoint)
        if client_secret.nil? || client_secret.to_s.empty?
          raise ArgumentError, "#{name}: an identity-endpoint verifier needs a client secret"
        end

        @name = name
        @authorization_endpoint = authorization_endpoint
        @token_endpoint = token_endpoint
        @identity_endpoint = identity_endpoint
        @client_id = client_id
        @client_secret = client_secret
        @redirect_uri = redirect_uri
        @scope = scope
        @pkce = pkce
        @authorize_params = authorize_params
        @identity_headers = identity_headers
        @read_identity = read_identity
        @http = http
      end

      # GitHub OAuth app. Subject: the numeric user id (logins can be renamed
      # and reused).
      def self.github(client_id:, client_secret:, redirect_uri:, user_agent: 'persona-protocol',
                      http: NetHttpClient.new)
        new(
          name: 'github',
          authorization_endpoint: 'https://github.com/login/oauth/authorize',
          token_endpoint: 'https://github.com/login/oauth/access_token',
          identity_endpoint: 'https://api.github.com/user',
          client_id: client_id, client_secret: client_secret, redirect_uri: redirect_uri,
          identity_headers: { 'Accept' => 'application/vnd.github+json', 'User-Agent' => user_agent },
          http: http,
        )
      end

      # Discord. Subject: the user id (snowflake), kept as the string Discord
      # sends. `identify` yields the id without email or guilds.
      def self.discord(client_id:, client_secret:, redirect_uri:, http: NetHttpClient.new)
        new(
          name: 'discord',
          authorization_endpoint: 'https://discord.com/oauth2/authorize',
          token_endpoint: 'https://discord.com/api/oauth2/token',
          identity_endpoint: 'https://discord.com/api/users/@me',
          client_id: client_id, client_secret: client_secret, redirect_uri: redirect_uri,
          scope: 'identify', pkce: false, http: http,
          # Show the consent screen every time, so a link is never completed
          # silently by a round-trip someone else started.
          authorize_params: { prompt: 'consent' },
        )
      end

      # uniba/auth (github.com/uniba/auth). Subject: the member id from the
      # versioned /api/v0/me, not the id_token `sub` (issuer-internal).
      def self.uniba_auth(client_id:, client_secret:, redirect_uri:, environment: :production,
                          http: NetHttpClient.new)
        new(
          name: 'uniba-auth', **UNIBA_AUTH.fetch(environment.to_sym),
          client_id: client_id, client_secret: client_secret, redirect_uri: redirect_uri,
          scope: 'openid', read_identity: READ_UNIBA_MEMBER, http: http,
        )
      end

      def authorize(state)
        query = { response_type: 'code', client_id: @client_id, redirect_uri: @redirect_uri, state: state }
        query[:scope] = @scope if @scope
        query.merge!(@authorize_params)
        stash = nil
        if @pkce
          code_verifier = SecureRandom.urlsafe_base64(32)
          query[:code_challenge] = Base64.urlsafe_encode64(Digest::SHA256.digest(code_verifier), padding: false)
          query[:code_challenge_method] = 'S256'
          stash = { code_verifier: code_verifier }
        end
        AuthorizeStart.new(url: "#{@authorization_endpoint}?#{URI.encode_www_form(query)}", stash: stash)
      end

      def verify(params, stash = nil)
        code = params[:code] || params['code']
        return nil if code.nil? || code.to_s.empty?

        access_token = exchange_code(code, stash)
        return nil if access_token.nil?

        body = @http.get(@identity_endpoint, @identity_headers.merge('Authorization' => "Bearer #{access_token}"))
        return nil if body.nil?

        read = @read_identity.call(JSON.parse(body))
        return nil if read.nil?

        Identity.new(provider: @name, subject: read[:subject], attributes: read[:attributes])
      rescue JSON::ParserError, SystemCallError, IOError, SocketError, Timeout::Error, OpenSSL::SSL::SSLError
        nil
      end

      private

      def exchange_code(code, stash)
        form = { grant_type: 'authorization_code', code: code, redirect_uri: @redirect_uri,
                 client_id: @client_id, client_secret: @client_secret }
        code_verifier = stash && (stash[:code_verifier] || stash['code_verifier'])
        form[:code_verifier] = code_verifier if code_verifier

        body = @http.post_form(@token_endpoint, form)
        return nil if body.nil?

        token = JSON.parse(body)['access_token']
        token.is_a?(String) && !token.empty? ? token : nil
      end

      def require_https!(label, url)
        raise ArgumentError, "#{label} must be https: #{url}" unless URI(url).scheme == 'https'
      end
    end
  end
end
