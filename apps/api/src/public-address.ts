import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { BlockList, isIP } from "node:net";

/** Which addresses are on the public internet. Node only, no other imports: the API and the local agent (apps/local-agent) download with it. */

// Separate lists: a BlockList also matches IPv4 addresses against IPv4-mapped IPv6 rules (::ffff:0:0/96).
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [network, prefix] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
    ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
    ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED_V4.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
    // Unspecified, loopback and IPv4-compatible (::a.b.c.d), IPv4-mapped and translated (could point anywhere in IPv4),
    // discard, documentation, 6to4, unique local, link local, the old site local, multicast.
    ["::", 96], ["::ffff:0:0", 96], ["::ffff:0:0:0", 96], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001:db8::", 32],
    ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) BLOCKED_V6.addSubnet(network, prefix, "ipv6");

/** Whether an address is private, local or otherwise not on the public internet. */
export function isBlockedAddress(address: string): boolean {
    const family = isIP(address);
    if (!family) return true;
    return family === 4 ? BLOCKED_V4.check(address, "ipv4") : BLOCKED_V6.check(address, "ipv6");
}

export class BlockedAddressError extends Error {
    readonly code = "EBLOCKED";
}

/** DNS lookup that fails when any address the name resolves to is blocked. */
export const safeLookup: typeof dnsLookup = ((hostname: string, options: unknown, callback: unknown) => {
    const opts = (typeof options === "object" && options ? options : {}) as { all?: boolean; family?: number };
    const done = (typeof options === "function" ? options : callback) as (error: Error | null, address?: string | LookupAddress[], family?: number) => void;
    dnsLookup(hostname, { ...opts, all: true }, (error, addresses) => {
        if (error) return done(error);
        if (!addresses.length || addresses.some((entry) => isBlockedAddress(entry.address))) return done(new BlockedAddressError(`blocked address for ${hostname}`));
        if (opts.all) return done(null, addresses);
        done(null, addresses[0].address, addresses[0].family);
    });
}) as typeof dnsLookup;
