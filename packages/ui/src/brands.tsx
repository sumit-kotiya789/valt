/**
 * Brand marks for logins and wallets, bundled (never fetched). Matched in order: URL host, then
 * title / network words, then the email domain of the username. Brands missing from
 * simple-icons (trademark removals) get a letter badge in their colour.
 */
import type { ItemData } from '@vault/core';
import {
  siAirbnb,
  siAirtel,
  siAnthropic,
  siApple,
  siBinance,
  siBitbucket,
  siBitcoin,
  siBnbchain,
  siCardano,
  siCashapp,
  siClaude,
  siCloudflare,
  siCoinbase,
  siDigitalocean,
  siDiscord,
  siDocker,
  siDropbox,
  siDuolingo,
  siEpicgames,
  siEthereum,
  siFacebook,
  siFigma,
  siFirebase,
  siFiverr,
  siGithub,
  siGitlab,
  siGmail,
  siGoogle,
  siGoogledrive,
  siGooglepay,
  siHackerrank,
  siHdfcbank,
  siIcicibank,
  siIcloud,
  siIndeed,
  siInstagram,
  siJio,
  siKucoin,
  siLeetcode,
  siLitecoin,
  siMedium,
  siMeta,
  siMongodb,
  siNetflix,
  siNetlify,
  siNotion,
  siNpm,
  siOkx,
  siPaypal,
  siPaytm,
  siPhonepe,
  siPinterest,
  siPlaystation,
  siPolygon,
  siProton,
  siProtonmail,
  siQuora,
  siReddit,
  siRevolut,
  siRiotgames,
  siShopify,
  siSignal,
  siSnapchat,
  siSolana,
  siSpotify,
  siStackoverflow,
  siSteam,
  siStripe,
  siSupabase,
  siSwiggy,
  siTelegram,
  siTether,
  siThreads,
  siTiktok,
  siTwitch,
  siUber,
  siUpwork,
  siValorant,
  siVenmo,
  siVercel,
  siWazirx,
  siWhatsapp,
  siWise,
  siWordpress,
  siX,
  siYoutube,
  siZerodha,
  siZoho,
  siZomato,
  siZoom,
} from 'simple-icons';
import { cx } from './ui.tsx';

export interface Brand {
  title: string;
  hex: string; // without '#'
  path?: string; // 24x24 SVG path; none = letter badge
}

const letter = (title: string, hex: string): Brand => ({ title, hex });

/** [brand, ...keys]. A key with a dot is a host (matches subdomains), otherwise a word or
 *  phrase in the title or network. Specific entries come before generic ones (Gmail > Google). */
const BRANDS: [Brand, ...string[]][] = [
  // Google family (before Google)
  [siGmail, 'gmail.com', 'mail.google.com', 'googlemail.com', 'gmail'],
  [siGoogledrive, 'drive.google.com', 'google drive', 'gdrive'],
  [siGooglepay, 'pay.google.com', 'google pay', 'gpay'],
  [siFirebase, 'firebase.google.com', 'firebase'],
  [siYoutube, 'youtube.com', 'youtu.be', 'youtube'],
  [siGoogle, 'google.com', 'google'],
  // Meta family
  [siInstagram, 'instagram.com', 'instagram', 'insta'],
  [siWhatsapp, 'whatsapp.com', 'whatsapp.net', 'wa.me', 'whatsapp'],
  [siThreads, 'threads.net', 'threads.com', 'threads'],
  [siFacebook, 'facebook.com', 'fb.com', 'messenger.com', 'facebook', 'messenger', 'fb'],
  [siMeta, 'meta.com', 'meta'],
  // social and chat
  [siDiscord, 'discord.com', 'discord.gg', 'discordapp.com', 'discord'],
  [siX, 'x.com', 'twitter.com', 'twitter'],
  [siTelegram, 'telegram.org', 't.me', 'telegram'],
  [siSignal, 'signal.org', 'signal'],
  [siSnapchat, 'snapchat.com', 'snapchat'],
  [siTiktok, 'tiktok.com', 'tiktok'],
  [siReddit, 'reddit.com', 'reddit'],
  [siPinterest, 'pinterest.com', 'pin.it', 'pinterest'],
  [letter('LinkedIn', '0A66C2'), 'linkedin.com', 'linkedin'],
  [siTwitch, 'twitch.tv', 'twitch'],
  [siQuora, 'quora.com', 'quora'],
  [siMedium, 'medium.com'],
  // streaming
  [siNetflix, 'netflix.com', 'netflix'],
  [siSpotify, 'spotify.com', 'spotify'],
  [letter('Prime Video', '00A8E1'), 'primevideo.com', 'prime video'],
  [letter('Hotstar', '1F80E0'), 'hotstar.com', 'jiohotstar.com', 'hotstar', 'jiohotstar'],
  // mail and accounts
  [siProtonmail, 'protonmail.com', 'protonmail', 'proton mail'],
  [siProton, 'proton.me', 'proton'],
  [siZoho, 'zoho.com', 'zoho.in', 'zoho'],
  [letter('Yahoo', '6001D2'), 'yahoo.com', 'ymail.com', 'yahoo'],
  [letter('Outlook', '0078D4'), 'outlook.com', 'hotmail.com', 'live.com', 'outlook', 'hotmail'],
  [letter('Microsoft', '00A4EF'), 'microsoft.com', 'microsoftonline.com', 'microsoft'],
  [siIcloud, 'icloud.com', 'me.com', 'icloud'],
  [siApple, 'apple.com', 'apple'],
  // AI
  [siClaude, 'claude.ai', 'claude'],
  [siAnthropic, 'anthropic.com', 'anthropic'],
  [letter('OpenAI', '10A37F'), 'openai.com', 'chatgpt.com', 'openai', 'chatgpt'],
  // developer
  [siGithub, 'github.com', 'github'],
  [siGitlab, 'gitlab.com', 'gitlab'],
  [siBitbucket, 'bitbucket.org', 'bitbucket'],
  [siDocker, 'docker.com', 'docker'],
  [siNpm, 'npmjs.com', 'npm'],
  [siVercel, 'vercel.com', 'vercel'],
  [siNetlify, 'netlify.com', 'netlify'],
  [siCloudflare, 'cloudflare.com', 'cloudflare'],
  [siDigitalocean, 'digitalocean.com', 'digitalocean', 'digital ocean'],
  [siSupabase, 'supabase.com', 'supabase'],
  [siMongodb, 'mongodb.com', 'mongodb'],
  [letter('Heroku', '79589F'), 'heroku.com', 'heroku'],
  [siStackoverflow, 'stackoverflow.com', 'stackoverflow', 'stack overflow'],
  [siLeetcode, 'leetcode.com', 'leetcode'],
  [siHackerrank, 'hackerrank.com', 'hackerrank'],
  [siWordpress, 'wordpress.com', 'wordpress'],
  [siShopify, 'shopify.com', 'shopify'],
  [siNotion, 'notion.so', 'notion.com', 'notion'],
  [siFigma, 'figma.com', 'figma'],
  [letter('Canva', '00C4CC'), 'canva.com', 'canva'],
  [letter('Slack', 'E01E5A'), 'slack.com', 'slack'],
  [siZoom, 'zoom.us', 'zoom'],
  [siDropbox, 'dropbox.com', 'dropbox'],
  // gaming
  [siSteam, 'steampowered.com', 'steamcommunity.com', 'steam'],
  [siEpicgames, 'epicgames.com', 'epic games'],
  [siPlaystation, 'playstation.com', 'playstation', 'psn'],
  [letter('Xbox', '107C10'), 'xbox.com', 'xbox'],
  [siValorant, 'valorant'],
  [siRiotgames, 'riotgames.com', 'riot games', 'riot'],
  // shopping, travel, telecom
  [letter('Amazon', 'FF9900'), 'amazon.com', 'amazon.in', 'amazon'],
  [letter('Flipkart', '2874F0'), 'flipkart.com', 'flipkart'],
  [siSwiggy, 'swiggy.com', 'swiggy'],
  [siZomato, 'zomato.com', 'zomato'],
  [siUber, 'uber.com', 'uber'],
  [siAirbnb, 'airbnb.com', 'airbnb'],
  [siJio, 'jio.com', 'jio'],
  [siAirtel, 'airtel.in', 'airtel'],
  // jobs and learning
  [siUpwork, 'upwork.com', 'upwork'],
  [siFiverr, 'fiverr.com', 'fiverr'],
  [siIndeed, 'indeed.com', 'indeed'],
  [letter('Naukri', '4A90E2'), 'naukri.com', 'naukri'],
  [siDuolingo, 'duolingo.com', 'duolingo'],
  // money
  [siPaypal, 'paypal.com', 'paypal'],
  [siStripe, 'stripe.com', 'stripe'],
  [siPaytm, 'paytm.com', 'paytm'],
  [siPhonepe, 'phonepe.com', 'phonepe'],
  [siRevolut, 'revolut.com', 'revolut'],
  [siWise, 'wise.com', 'wise'],
  [siVenmo, 'venmo.com', 'venmo'],
  [siCashapp, 'cash.app', 'cashapp', 'cash app'],
  [siZerodha, 'zerodha.com', 'zerodha', 'kite'],
  [letter('Groww', '00D09C'), 'groww.in', 'groww'],
  [letter('Upstox', '5A298B'), 'upstox.com', 'upstox'],
  [siHdfcbank, 'hdfcbank.com', 'hdfc'],
  [siIcicibank, 'icicibank.com', 'icici'],
  [letter('SBI', '22409A'), 'onlinesbi.sbi', 'sbi.co.in', 'sbi'],
  // crypto: wallets and exchanges
  [letter('MetaMask', 'F6851B'), 'metamask.io', 'metamask'],
  [letter('Phantom', 'AB9FF2'), 'phantom.app', 'phantom'],
  [letter('Trust Wallet', '3375BB'), 'trustwallet.com', 'trust wallet', 'trustwallet'],
  [letter('Ledger', '000000'), 'ledger.com', 'ledger'],
  [siBinance, 'binance.com', 'binance'],
  [siCoinbase, 'coinbase.com', 'coinbase'],
  [siOkx, 'okx.com', 'okx'],
  [siKucoin, 'kucoin.com', 'kucoin'],
  [siWazirx, 'wazirx.com', 'wazirx'],
  [letter('Bybit', 'F7A600'), 'bybit.com', 'bybit'],
  [letter('CoinDCX', '2F6BFF'), 'coindcx.com', 'coindcx'],
  // crypto: networks and tokens
  [siBitcoin, 'bitcoin', 'btc'],
  [siEthereum, 'ethereum', 'eth', 'erc20'],
  [siSolana, 'solana', 'sol'],
  [siPolygon, 'polygon', 'matic'],
  [siBnbchain, 'bnb chain', 'bnb', 'bsc', 'bep20'],
  [siTether, 'tether', 'usdt'],
  [siCardano, 'cardano', 'ada'],
  [siLitecoin, 'litecoin', 'ltc'],
  [letter('Tron', 'FF060A'), 'tron', 'trx', 'trc20'],
];

const host = (url: string) => {
  try {
    return new URL(/^[a-z][\w+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(
      /^www\./,
      '',
    );
  } catch {
    return '';
  }
};
const byHost = (h: string) =>
  h
    ? BRANDS.find(([, ...k]) => k.some((x) => x.includes('.') && (h === x || h.endsWith(`.${x}`))))
    : undefined;
const byWords = (text: string) => {
  const w = ` ${text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(' ')} `;
  return w.trim()
    ? BRANDS.find(([, ...k]) => k.some((x) => !x.includes('.') && w.includes(` ${x} `)))
    : undefined;
};

/** The brand an item belongs to, if any. Only logins and wallets get one. */
export function brandOf(title: string, d: ItemData): Brand | null {
  const hit =
    d.kind === 'credential'
      ? (byHost(host(d.url)) ??
        byWords(title) ??
        byHost(/@([\w.-]+)$/.exec(d.username.trim())?.[1]?.toLowerCase() ?? ''))
      : d.kind === 'wallet'
        ? (byWords(title) ?? byWords(d.network))
        : d.kind === 'custom'
          ? byWords(title)
          : undefined;
  return hit?.[0] ?? null;
}

/** sRGB relative luminance (0 black ... 1 white) of a 6-digit hex colour. */
function luminance(hex: string) {
  const c = [0, 2, 4].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

/** Same tinted tile as the type icons, so a list of mixed brands reads calm: a faint wash
 *  of the brand colour behind the mark in that colour, pulled toward the text colour so it
 *  stays readable in both themes. Near-black brands (X, GitHub) use the text colour. */
export function BrandTile({
  brand,
  className,
  iconClass,
}: {
  brand: Brand;
  className?: string;
  iconClass?: string;
}) {
  const c = `#${brand.hex}`;
  return (
    <span
      aria-hidden
      className={cx('grid shrink-0 place-items-center', className)}
      style={{
        backgroundColor: `color-mix(in oklab, ${c} 14%, var(--raised))`,
        color:
          luminance(brand.hex) < 0.03 ? 'var(--fg)' : `color-mix(in oklab, ${c} 75%, var(--fg))`,
      }}
    >
      {brand.path ? (
        <svg viewBox="0 0 24 24" className={cx('size-5', iconClass)} fill="currentColor">
          <path d={brand.path} />
        </svg>
      ) : (
        <span className="text-lg leading-none font-bold">{brand.title[0]}</span>
      )}
    </span>
  );
}
