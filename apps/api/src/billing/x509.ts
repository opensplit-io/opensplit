/**
 * Just enough DER and X.509 to check an App Store certificate chain with
 * WebCrypto: the signed bytes, the signature, the EC public key, the
 * validity dates and the extension OIDs. Not a general certificate parser.
 */

export class CertError extends Error {}

interface Node {
  tag: number;
  start: number;
  header: number;
  end: number;
}

function readNode(bytes: Uint8Array, offset: number): Node {
  if (offset + 2 > bytes.length) throw new CertError('der');
  const tag = bytes[offset]!;
  let length = bytes[offset + 1]!;
  let header = 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count < 1 || count > 3) throw new CertError('der');
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[offset + 2 + i]!;
    header += count;
  }
  const end = offset + header + length;
  if (end > bytes.length) throw new CertError('der');
  return { tag, start: offset, header, end };
}

function children(bytes: Uint8Array, parent: Node): Node[] {
  const out: Node[] = [];
  for (let p = parent.start + parent.header; p < parent.end; ) {
    const child = readNode(bytes, p);
    out.push(child);
    p = child.end;
  }
  return out;
}

const contentOf = (bytes: Uint8Array<ArrayBuffer>, n: Node) => bytes.subarray(n.start + n.header, n.end);
const wholeOf = (bytes: Uint8Array<ArrayBuffer>, n: Node) => bytes.subarray(n.start, n.end);

function readOid(bytes: Uint8Array): string {
  const parts = [Math.floor(bytes[0]! / 40), bytes[0]! % 40];
  let value = 0;
  for (let i = 1; i < bytes.length; i++) {
    value = value * 128 + (bytes[i]! & 0x7f);
    if (!(bytes[i]! & 0x80)) {
      parts.push(value);
      value = 0;
    }
  }
  return parts.join('.');
}

function readTime(bytes: Uint8Array<ArrayBuffer>, n: Node): number {
  const text = new TextDecoder().decode(contentOf(bytes, n));
  const utc = n.tag === 0x17;
  const match = (utc ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/ : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/).exec(text);
  if (!match) throw new CertError('time');
  let year = Number(match[1]);
  if (utc) year += year >= 50 ? 1900 : 2000;
  return Date.UTC(year, Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6]));
}

const CURVES: Record<string, { name: 'P-256' | 'P-384' | 'P-521'; size: number }> = {
  '1.2.840.10045.3.1.7': { name: 'P-256', size: 32 },
  '1.3.132.0.34': { name: 'P-384', size: 48 },
  '1.3.132.0.35': { name: 'P-521', size: 66 },
};

const HASHES: Record<string, string> = {
  '1.2.840.10045.4.3.2': 'SHA-256',
  '1.2.840.10045.4.3.3': 'SHA-384',
  '1.2.840.10045.4.3.4': 'SHA-512',
};

export interface Certificate {
  der: Uint8Array<ArrayBuffer>;
  tbs: Uint8Array<ArrayBuffer>;
  /** Hash of the ECDSA signature on this certificate. */
  hash: string;
  /** ECDSA-Sig-Value (DER). */
  signature: Uint8Array<ArrayBuffer>;
  issuer: Uint8Array<ArrayBuffer>;
  subject: Uint8Array<ArrayBuffer>;
  spki: Uint8Array<ArrayBuffer>;
  curve: { name: 'P-256' | 'P-384' | 'P-521'; size: number };
  notBefore: number;
  notAfter: number;
  extensions: Set<string>;
}

/** Parse an ECDSA X.509 certificate (the only kind Apple uses for App Store signing). */
export function parseCertificate(der: Uint8Array<ArrayBuffer>): Certificate {
  try {
    const [tbsNode, algNode, sigNode] = children(der, readNode(der, 0));
    if (!tbsNode || !algNode || !sigNode) throw new CertError('der');
    const tbs = children(der, tbsNode);
    const i = tbs[0]!.tag === 0xa0 ? 1 : 0;
    const [issuer, validity, subject, spki] = [tbs[i + 2]!, tbs[i + 3]!, tbs[i + 4]!, tbs[i + 5]!];
    const [notBefore, notAfter] = children(der, validity);
    const [keyAlg] = children(der, spki);
    const [keyType, curveOid] = children(der, keyAlg!);
    if (readOid(contentOf(der, keyType!)) !== '1.2.840.10045.2.1') throw new CertError('not_ec');
    const curve = CURVES[readOid(contentOf(der, curveOid!))];
    const hash = HASHES[readOid(contentOf(der, children(der, algNode)[0]!))];
    if (!curve || !hash) throw new CertError('algorithm');

    const extensions = new Set<string>();
    const wrapper = tbs.find((n) => n.tag === 0xa3);
    if (wrapper) {
      for (const ext of children(der, children(der, wrapper)[0]!)) extensions.add(readOid(contentOf(der, children(der, ext)[0]!)));
    }
    return {
      der,
      tbs: wholeOf(der, tbsNode),
      hash,
      // A BIT STRING starts with the count of unused bits (0 here).
      signature: contentOf(der, sigNode).subarray(1),
      issuer: wholeOf(der, issuer),
      subject: wholeOf(der, subject),
      spki: wholeOf(der, spki),
      curve,
      notBefore: readTime(der, notBefore!),
      notAfter: readTime(der, notAfter!),
      extensions,
    };
  } catch (error) {
    if (error instanceof CertError) throw error;
    throw new CertError('der');
  }
}

/** ECDSA-Sig-Value (DER) to the raw r||s that WebCrypto expects. */
export function derSignatureToRaw(sig: Uint8Array<ArrayBuffer>, size: number): Uint8Array<ArrayBuffer> {
  const [r, s] = children(sig, readNode(sig, 0));
  if (!r || !s) throw new CertError('signature');
  const out = new Uint8Array(size * 2);
  const put = (n: Node, at: number) => {
    let value = contentOf(sig, n);
    while (value.length > size && value[0] === 0) value = value.subarray(1);
    if (value.length > size) throw new CertError('signature');
    out.set(value, at + size - value.length);
  };
  put(r, 0);
  put(s, size);
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export function importCertKey(cert: Certificate): Promise<CryptoKey> {
  return crypto.subtle.importKey('spki', cert.spki, { name: 'ECDSA', namedCurve: cert.curve.name }, false, ['verify']);
}

/** True when `child` names `parent` as its issuer and carries a valid signature from it. */
export async function isSignedBy(child: Certificate, parent: Certificate): Promise<boolean> {
  if (!equalBytes(child.issuer, parent.subject)) return false;
  try {
    const key = await importCertKey(parent);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: child.hash }, key, derSignatureToRaw(child.signature, parent.curve.size), child.tbs);
  } catch {
    return false;
  }
}
