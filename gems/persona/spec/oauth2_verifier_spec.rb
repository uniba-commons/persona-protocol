# Behaviour of the identity-endpoint verifier beyond the shared vectors
# (conformance/identity-endpoint.json). Mirrors oauth2_verifier.test.ts.
describe Persona::Oidc::OAuth2Verifier do
  let(:client) { { client_id: 'client-1', client_secret: 'secret-1', redirect_uri: 'https://app.example.test/cb' } }
  let(:base) do
    { name: 'x', authorization_endpoint: 'https://idp.test/authorize', token_endpoint: 'https://idp.test/token',
      identity_endpoint: 'https://idp.test/me', **client }
  end

  def query(url)
    URI.decode_www_form(URI(url).query).to_h
  end

  it 'github sends a PKCE challenge and stashes the verifier' do
    start = described_class.github(**client).authorize('st-1')
    expect(start.url).to start_with 'https://github.com/login/oauth/authorize?'
    expect(query(start.url)).to include('state' => 'st-1', 'code_challenge_method' => 'S256')
    expect(start.stash[:code_verifier]).not_to be_empty
  end

  it 'discord asks only for identify and sends no PKCE' do
    start = described_class.discord(**client).authorize('st-1')
    expect(query(start.url)).to include('scope' => 'identify', 'prompt' => 'consent')
    expect(query(start.url)).not_to have_key 'code_challenge'
    expect(start.stash).to be_nil
  end

  it 'uniba-auth asks only for openid and switches hosts for staging' do
    prod = described_class.uniba_auth(**client).authorize('s').url
    expect(URI(prod).host).to eq 'auth.uniba.jp'
    expect(query(prod)['scope']).to eq 'openid'
    stg = described_class.uniba_auth(**client, environment: :staging).authorize('s').url
    expect(URI(stg).host).to eq 'auth-stg.uniba.jp'
  end

  it 'refuses plain-http endpoints and a missing client secret' do
    expect { described_class.new(**base, identity_endpoint: 'http://idp.test/me') }.to raise_error(ArgumentError, /https/)
    expect { described_class.new(**base, token_endpoint: 'http://idp.test/token') }.to raise_error(ArgumentError, /https/)
    expect { described_class.new(**base, client_secret: '') }.to raise_error(ArgumentError, /secret/)
  end

  it 'returns nil when the network fails' do
    http = Class.new { def post_form(*) = raise(Errno::ECONNREFUSED) }.new
    expect(described_class.new(**base, http: http).verify({ code: 'c' })).to be_nil
  end

  it 'reads stable ids only' do
    expect(described_class.stable_id('a')).to eq 'a'
    expect(described_class.stable_id(42)).to eq '42'
    expect(described_class.stable_id('')).to be_nil
    expect(described_class.stable_id(-1)).to be_nil
    expect(described_class.stable_id(1.5)).to be_nil
    expect(described_class.stable_id(2**60)).to be_nil
    expect(described_class.stable_id(true)).to be_nil
  end
end
