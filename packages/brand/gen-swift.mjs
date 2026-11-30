// Writes apps/ios/Shared/Brand.swift from brand.json, so the iOS app and its
// widget use the same name, colors and identifiers as the web.
// Run: node packages/brand/gen-swift.mjs  (CI checks the file is up to date)
import { readFileSync, writeFileSync } from 'node:fs';

const brand = JSON.parse(readFileSync(new URL('./brand.json', import.meta.url), 'utf8'));

function color(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  const part = (shift) => (((n >> shift) & 255) / 255).toFixed(4);
  return `Color(red: ${part(16)}, green: ${part(8)}, blue: ${part(0)})`;
}

const str = (value) => JSON.stringify(value);

const out = `// Generated from packages/brand/brand.json by packages/brand/gen-swift.mjs. Do not edit.
import SwiftUI

enum Brand {
    static let name = ${str(brand.name)}
    static let tagline = ${str(brand.tagline)}
    static let domain = ${str(brand.domain)}
    static let webURL = ${str(brand.webUrl)}
    static let supportEmail = ${str(brand.supportEmail)}
    static let bundleId = ${str(brand.ios.bundleId)}
    static let appGroup = ${str(brand.ios.appGroup)}
    static let urlScheme = ${str(brand.ios.urlScheme)}
    static let repository = ${str(brand.repository)}

${Object.entries(brand.colors)
  .map(([key, hex]) => `    /// ${hex}\n    static let ${key} = ${color(hex)}`)
  .join('\n')}
}
`;

writeFileSync(new URL('../../apps/ios/Shared/Brand.swift', import.meta.url), out);
console.log('wrote apps/ios/Shared/Brand.swift');
