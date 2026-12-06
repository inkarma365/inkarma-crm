import { hostname } from "./network";

const providers: [string, string[]][] = [
  ["Cloudflare", ["cloudflare.com", "cloudflare.net"]],
  ["Aruba", ["aruba.it", "arubadns.it", "technorail.com"]],
  ["Register.it", ["register.it", "register.eu", "register365.com", "nameserver.it"]],
  ["GoDaddy", ["domaincontrol.com"]],
  ["Amazon Route 53", ["awsdns.com", "awsdns.net", "awsdns.org", "awsdns.co.uk"]],
  ["Google", ["googledomains.com", "google.com", "googlehosted.com"]],
  ["Microsoft Azure", ["azure-dns.com", "azure-dns.net", "azure-dns.org", "azure-dns.info"]],
  ["OVHcloud", ["ovh.net", "ovh.com", "ovh.ca"]],
  ["SiteGround", ["siteground.net", "siteground.com", "sgvps.net"]],
  ["Hostinger", ["dns-parking.com", "hostinger.com", "hostinger-dns.com"]],
  ["Netsons", ["netsons.com", "netsons.net"]],
  ["Serverplan", ["serverplan.com", "serverplan.net", "dnsserver.eu", "dnswindows.net"]],
  ["Keliweb", ["keliweb.com", "keliweb.it", "keliweb.net"]],
  ["IONOS", ["ui-dns.de", "ui-dns.biz", "ui-dns.com", "ui-dns.org", "ionos.com"]],
  ["Namecheap", ["registrar-servers.com", "namecheaphosting.com"]],
  ["DNSimple", ["dnsimple.com", "dnsimple.net", "dnsimple.org", "dnsimple-edge.net"]],
  ["Vercel", ["vercel-dns.com", "vercel-dns.net"]],
  ["Netlify", ["netlify.com"]],
  ["NS1", ["nsone.net"]],
  ["Wix", ["wixdns.net", "wix.com"]],
  ["Squarespace", ["squarespacedns.com", "squarespace.com"]],
  ["Tophost", ["th.seeweb.it", "tophost.it"]],
  ["Seeweb", ["seeweb.it"]],
  ["VHosting", ["vhosting-it.com", "vhosting-it.net"]],
  ["Shellrent", ["shellrent.com", "shellrent.net"]],
  ["DNS Made Easy", ["dnsmadeeasy.com"]],
  ["DigitalOcean", ["digitalocean.com"]],
];

const countrySuffixLabels = new Set(["ac", "co", "com", "edu", "gov", "net", "nom", "org"]);

export function guessDnsProvider(nameservers: string[]): string | null {
  const hosts = nameservers.map(hostname).filter((name) => name !== null);
  for (const host of hosts) {
    if (/(?:^|\.)awsdns-\d+\.(?:com|net|org|co\.uk)$/.test(host)) return "Amazon Route 53";
    for (const [provider, suffixes] of providers) {
      if (suffixes.some((suffix) => host === suffix || host.endsWith("." + suffix))) return provider;
    }
  }
  if (!hosts.length) return null;
  const labels = hosts[0].split(".");
  // Cover common two-label country suffixes without adding a public suffix list dependency.
  const countrySuffix = labels.at(-1)!.length === 2 && countrySuffixLabels.has(labels.at(-2)!);
  return labels.slice(countrySuffix ? -3 : -2).join(".");
}
