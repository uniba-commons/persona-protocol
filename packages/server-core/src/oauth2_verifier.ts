// The identity-endpoint verifier (docs/spec P-16): for providers that issue no
// OpenID Connect id_token, or whose id_token subject is not the stable account
// identifier. A confidential client
// exchanges the code at the token endpoint, presents the access token to the
// provider's identity endpoint, and takes the subject from the stable account
// identifier in the answer. Both calls go over TLS; the access token never
// leaves verify(). Web Crypto + fetch only.

import type { AuthorizeStart, Identity, OidcProvider } from './oidc.js';

// What a provider's identity endpoint said, reduced to the subject and any
// attributes the verifier keeps. Return null when the answer carries no stable
// identifier.
export type IdentityReader = (body: unknown) => { subject: string; attributes?: Record<string, unknown> } | null;

export type OAuth2VerifierConfig = {
  // Stored on account bindings and matched by the registry.
  name: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  identityEndpoint: string;
  clientId: string;
  // Required: without a client secret the code exchange proves nothing about
  // who asked for it.
  clientSecret: string;
  redirectUri: string;
  scope?: string;
  // Send a PKCE challenge (default true). Turn off only for a provider that
  // rejects it.
  pkce?: boolean;
  authorizeParams?: Record<string, string>;
  // Extra headers for the identity request (some providers require a
  // User-Agent or an API version).
  identityHeaders?: Record<string, string>;
  // Reads the subject (and attributes) out of the identity response. Defaults
  // to the top-level `id`.
  readIdentity?: IdentityReader;
  fetch?: typeof fetch;
};

const b64url = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const randomB64url = (bytes: number): string => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

const s256Challenge = async (verifier: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(digest));
};

const requireHttps = (label: string, url: string): void => {
  if (new URL(url).protocol !== 'https:') throw new Error(`${label} must be https: ${url}`);
};

// A stable account identifier as a string: a non-empty string, or a
// non-negative safe integer (some providers return numeric ids).
export const stableId = (value: unknown): string | null => {
  if (typeof value === 'string') return value === '' ? null : value;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
};

const readTopLevelId: IdentityReader = (body) => {
  if (typeof body !== 'object' || body === null) return null;
  const subject = stableId((body as Record<string, unknown>).id);
  return subject ? { subject } : null;
};

export const createOAuth2VerifierProvider = (config: OAuth2VerifierConfig): OidcProvider => {
  requireHttps('tokenEndpoint', config.tokenEndpoint);
  requireHttps('identityEndpoint', config.identityEndpoint);
  if (!config.clientSecret) throw new Error(`${config.name}: an identity-endpoint verifier needs a client secret`);

  const fetchImpl = config.fetch ?? fetch;
  const pkce = config.pkce ?? true;
  const readIdentity = config.readIdentity ?? readTopLevelId;

  return {
    name: config.name,

    async authorize(state: string): Promise<AuthorizeStart> {
      const url = new URL(config.authorizationEndpoint);
      const params: Record<string, string> = {
        response_type: 'code',
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        state,
        ...(config.scope ? { scope: config.scope } : {}),
        ...config.authorizeParams,
      };
      let stash: Record<string, string> | undefined;
      if (pkce) {
        const codeVerifier = randomB64url(32);
        params.code_challenge = await s256Challenge(codeVerifier);
        params.code_challenge_method = 'S256';
        stash = { codeVerifier };
      }
      for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
      return { url: url.toString(), stash };
    },

    async verify(params: Record<string, unknown>, stash?: Record<string, string>): Promise<Identity | null> {
      const code = params.code;
      if (typeof code !== 'string' || code === '') return null;

      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.redirectUri,
        client_id: config.clientId,
        client_secret: config.clientSecret,
      });
      if (stash?.codeVerifier) body.set('code_verifier', stash.codeVerifier);

      let accessToken: string;
      try {
        const res = await fetchImpl(config.tokenEndpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
          body,
        });
        if (!res.ok) return null;
        const tokens = (await res.json()) as { access_token?: unknown };
        if (typeof tokens.access_token !== 'string' || tokens.access_token === '') return null;
        accessToken = tokens.access_token;
      } catch {
        return null;
      }

      let answer: unknown;
      try {
        const res = await fetchImpl(config.identityEndpoint, {
          headers: { accept: 'application/json', ...config.identityHeaders, authorization: `Bearer ${accessToken}` },
        });
        if (!res.ok) return null;
        answer = await res.json();
      } catch {
        return null;
      }

      const read = readIdentity(answer);
      if (!read) return null;
      return read.attributes === undefined
        ? { provider: config.name, subject: read.subject }
        : { provider: config.name, subject: read.subject, attributes: read.attributes };
    },
  };
};

// ---- Presets ---------------------------------------------------------------

type ClientConfig = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
};

// GitHub OAuth app. Subject: the numeric user id (logins can be renamed and
// reused). No scope is requested; /user answers with the public profile.
export const githubProvider = (config: ClientConfig & { userAgent?: string }): OidcProvider =>
  createOAuth2VerifierProvider({
    name: 'github',
    authorizationEndpoint: 'https://github.com/login/oauth/authorize',
    tokenEndpoint: 'https://github.com/login/oauth/access_token',
    identityEndpoint: 'https://api.github.com/user',
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    identityHeaders: {
      accept: 'application/vnd.github+json',
      'user-agent': config.userAgent ?? 'persona-protocol',
    },
    fetch: config.fetch,
  });

// Discord. Subject: the user id (snowflake), kept as the string Discord sends.
// `identify` yields the id without email or guilds. Discord takes no PKCE.
export const discordProvider = (config: ClientConfig): OidcProvider =>
  createOAuth2VerifierProvider({
    name: 'discord',
    authorizationEndpoint: 'https://discord.com/oauth2/authorize',
    tokenEndpoint: 'https://discord.com/api/oauth2/token',
    identityEndpoint: 'https://discord.com/api/users/@me',
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    scope: 'identify',
    pkce: false,
    // Show the consent screen every time, so a link is never completed
    // silently by a round-trip someone else started.
    authorizeParams: { prompt: 'consent' },
    fetch: config.fetch,
  });

// uniba/auth (github.com/uniba/auth). Subject: the member id (`mem_…`) from the
// versioned /api/v0/me, not the id_token `sub` (issuer-internal). Attributes:
// the ids of the member's teams, as of the link — nothing else from /me
// (email, name and chat accounts are dropped).
const UNIBA_AUTH = {
  production: {
    authorizationEndpoint: 'https://auth.uniba.jp/authorize',
    tokenEndpoint: 'https://id.uniba.jp/v1/oauth2/token',
    identityEndpoint: 'https://auth.uniba.jp/api/v0/me',
  },
  staging: {
    authorizationEndpoint: 'https://auth-stg.uniba.jp/authorize',
    tokenEndpoint: 'https://id-stg.uniba.jp/v1/oauth2/token',
    identityEndpoint: 'https://auth-stg.uniba.jp/api/v0/me',
  },
} as const;

export const readUnibaMember: IdentityReader = (body) => {
  if (typeof body !== 'object' || body === null) return null;
  const me = body as Record<string, unknown>;
  if (typeof me.id !== 'string' || !me.id.startsWith('mem_')) return null;
  if (!Array.isArray(me.teams)) return null;
  const teams: string[] = [];
  for (const t of me.teams) {
    const id = typeof t === 'object' && t !== null ? (t as Record<string, unknown>).id : undefined;
    if (typeof id !== 'string' || id === '') return null;
    teams.push(id);
  }
  return { subject: me.id, attributes: { teams } };
};

export type UnibaAuthConfig = ClientConfig & { environment?: 'production' | 'staging' };

export const unibaAuthProvider = (config: UnibaAuthConfig): OidcProvider =>
  createOAuth2VerifierProvider({
    name: 'uniba-auth',
    ...UNIBA_AUTH[config.environment ?? 'production'],
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    scope: 'openid',
    readIdentity: readUnibaMember,
    fetch: config.fetch,
  });
