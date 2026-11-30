import { isoBase64URL, isoCBOR } from '@simplewebauthn/server/helpers';

/**
 * A software passkey: a P-256 key pair that answers WebAuthn create() and
 * get() the way a platform authenticator does (attestation "none", user
 * present and verified, backed up). Tests use it to drive the real
 * @simplewebauthn/server verification end to end.
 */

const enc = new TextEncoder();

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(data)));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function uint32(value: number): Uint8Array {
  return Uint8Array.from([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]);
}

/** WebCrypto returns ECDSA signatures as raw r||s; WebAuthn wants ASN.1 DER. */
function rawToDer(raw: Uint8Array): Uint8Array {
  const integer = (bytes: Uint8Array) => {
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    let value: Uint8Array = bytes.slice(start);
    if ((value[0]! & 0x80) !== 0) value = concat(Uint8Array.from([0]), value);
    return concat(Uint8Array.from([0x02, value.length]), value);
  };
  const body = concat(integer(raw.slice(0, 32)), integer(raw.slice(32)));
  return concat(Uint8Array.from([0x30, body.length]), body);
}

const b64 = (bytes: Uint8Array) => isoBase64URL.fromBuffer(Uint8Array.from(bytes));

export interface CreationOptions {
  challenge: string;
  user: { id: string };
}

export interface RequestOptions {
  challenge: string;
}

export class SoftPasskey {
  counter = 0;
  /** base64url user handle, set at registration. */
  userHandle = '';

  private constructor(
    readonly rawId: Uint8Array,
    private readonly keys: CryptoKeyPair,
    private readonly origin: string,
    private readonly rpId: string,
  ) {}

  static async create(origin: string, rpId: string): Promise<SoftPasskey> {
    const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair;
    return new SoftPasskey(crypto.getRandomValues(new Uint8Array(16)), keys, origin, rpId);
  }

  get id(): string {
    return b64(this.rawId);
  }

  private clientData(type: 'webauthn.create' | 'webauthn.get', challenge: string, origin = this.origin): Uint8Array {
    return enc.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** Answer navigator.credentials.create(). */
  async register(options: CreationOptions, overrides: { origin?: string } = {}) {
    this.userHandle = options.user.id;
    const jwk = (await crypto.subtle.exportKey('jwk', this.keys.publicKey)) as JsonWebKey;
    const cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, isoBase64URL.toBuffer(jwk.x!)],
        [-3, isoBase64URL.toBuffer(jwk.y!)],
      ]),
    );
    const flags = 0x01 | 0x04 | 0x08 | 0x10 | 0x40; // UP, UV, BE, BS, AT
    const authData = concat(
      await sha256(enc.encode(this.rpId)),
      Uint8Array.from([flags]),
      uint32(this.counter),
      new Uint8Array(16), // AAGUID
      Uint8Array.from([(this.rawId.length >> 8) & 0xff, this.rawId.length & 0xff]),
      this.rawId,
      cose,
    );
    const attestationObject = isoCBOR.encode(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]) as never,
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: b64(this.clientData('webauthn.create', options.challenge, overrides.origin)),
        attestationObject: b64(attestationObject),
        transports: ['internal', 'hybrid'],
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }

  /** Answer navigator.credentials.get(). */
  async authenticate(options: RequestOptions, overrides: { userHandle?: string } = {}) {
    const flags = 0x01 | 0x04 | 0x08 | 0x10; // UP, UV, BE, BS
    const authData = concat(await sha256(enc.encode(this.rpId)), Uint8Array.from([flags]), uint32(this.counter));
    const clientDataJSON = this.clientData('webauthn.get', options.challenge);
    const signed = concat(authData, await sha256(clientDataJSON));
    const raw = new Uint8Array(
      await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, this.keys.privateKey, Uint8Array.from(signed)),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: b64(clientDataJSON),
        authenticatorData: b64(authData),
        signature: b64(rawToDer(raw)),
        userHandle: overrides.userHandle ?? this.userHandle,
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }
}
