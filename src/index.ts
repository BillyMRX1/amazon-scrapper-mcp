#!/usr/bin/env node

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { chromium, Browser, Page } from "playwright";

interface ProductData {
  url: string;
  asin: string;
  title: string;
  price: string;
  originalPrice: string;
  discount: string;
  currency: string;
  brand: string;
  seller: string;
  category: string;
  description: string;
  features: string[];
  specs: Record<string, string>;
  images: string[];
  rating: string;
  ratingValue: number;
  reviewCount: string;
  availability: string;
  isPrime: boolean;
  productDimensions: string;
  weight: string;
  dateFirstAvailable: string;
  bestSellerRank: string;
  error?: string;
}

interface SearchResult {
  asin: string;
  title: string;
  url: string;
  price: string;
  rating: string;
  reviewCount: string;
  image: string;
  isPrime: boolean;
  isBestSeller: boolean;
}

interface SearchResults {
  query: string;
  totalResults: string;
  results: SearchResult[];
  error?: string;
}

interface LocaleConfig {
  domain: string;
  acceptLanguage: string;
  currencySymbol: string;
  currency: string;
}

const LOCALE_MAP: Record<string, LocaleConfig> = {
  "amazon.com":     { domain: "amazon.com",     acceptLanguage: "en-US,en;q=0.9", currencySymbol: "$", currency: "USD" },
  "amazon.co.uk":   { domain: "amazon.co.uk",   acceptLanguage: "en-GB,en;q=0.9", currencySymbol: "£", currency: "GBP" },
  "amazon.de":      { domain: "amazon.de",      acceptLanguage: "de-DE,de;q=0.9,en;q=0.8", currencySymbol: "€", currency: "EUR" },
  "amazon.fr":      { domain: "amazon.fr",      acceptLanguage: "fr-FR,fr;q=0.9,en;q=0.8", currencySymbol: "€", currency: "EUR" },
  "amazon.co.jp":   { domain: "amazon.co.jp",   acceptLanguage: "ja-JP,ja;q=0.9,en;q=0.8", currencySymbol: "¥", currency: "JPY" },
  "amazon.ca":      { domain: "amazon.ca",      acceptLanguage: "en-CA,en;q=0.9", currencySymbol: "$", currency: "CAD" },
  "amazon.com.au":  { domain: "amazon.com.au",  acceptLanguage: "en-AU,en;q=0.9", currencySymbol: "$", currency: "AUD" },
  "amazon.es":      { domain: "amazon.es",      acceptLanguage: "es-ES,es;q=0.9,en;q=0.8", currencySymbol: "€", currency: "EUR" },
  "amazon.it":      { domain: "amazon.it",      acceptLanguage: "it-IT,it;q=0.9,en;q=0.8", currencySymbol: "€", currency: "EUR" },
  "amazon.nl":      { domain: "amazon.nl",      acceptLanguage: "nl-NL,nl;q=0.9,en;q=0.8", currencySymbol: "€", currency: "EUR" },
  "amazon.com.br":  { domain: "amazon.com.br",  acceptLanguage: "pt-BR,pt;q=0.9,en;q=0.8", currencySymbol: "R$", currency: "BRL" },
  "amazon.com.mx":  { domain: "amazon.com.mx",  acceptLanguage: "es-MX,es;q=0.9,en;q=0.8", currencySymbol: "$", currency: "MXN" },
  "amazon.in":      { domain: "amazon.in",      acceptLanguage: "en-IN,en;q=0.9", currencySymbol: "₹", currency: "INR" },
  "amazon.sg":      { domain: "amazon.sg",      acceptLanguage: "en-SG,en;q=0.9", currencySymbol: "$", currency: "SGD" },
  "amazon.ae":      { domain: "amazon.ae",      acceptLanguage: "en-AE,en;q=0.9,ar;q=0.8", currencySymbol: "AED", currency: "AED" },
  "amazon.sa":      { domain: "amazon.sa",      acceptLanguage: "ar-SA,ar;q=0.9,en;q=0.8", currencySymbol: "SAR", currency: "SAR" },
  "amazon.se":      { domain: "amazon.se",      acceptLanguage: "sv-SE,sv;q=0.9,en;q=0.8", currencySymbol: "kr", currency: "SEK" },
  "amazon.pl":      { domain: "amazon.pl",      acceptLanguage: "pl-PL,pl;q=0.9,en;q=0.8", currencySymbol: "zł", currency: "PLN" },
  "amazon.com.tr":  { domain: "amazon.com.tr",  acceptLanguage: "tr-TR,tr;q=0.9,en;q=0.8", currencySymbol: "₺", currency: "TRY" },
  "amazon.eg":      { domain: "amazon.eg",      acceptLanguage: "ar-EG,ar;q=0.9,en;q=0.8", currencySymbol: "EGP", currency: "EGP" },
};

function getLocaleFromUrl(url: string): LocaleConfig {
  for (const [domain, config] of Object.entries(LOCALE_MAP)) {
    if (url.includes(domain)) return config;
  }
  return LOCALE_MAP["amazon.com"];
}

const BRAND_PREFIXES = [
  "Visit the ", "Brand: ", "Store: ",
  "ブランド: ", "ストア: ",
  "Marke: ", "Besuche den ",
  "Marque : ", "Marque: ", "Visiter la boutique ",
  "Marca: ", "Visita la tienda de ",
  "Marca: ", "Visita lo Store di ",
  "Marca: ", "Visite a loja ",
  "Merk: ", "Bezoek de ",
  "Marka: ",
  "Varumärke: ",
];

const BRAND_SUFFIXES = [
  " Store", " store", "-Store", " Shop", " shop",
  "ストア",
];

const DATE_LABELS = [
  "date first available",
  "発売日",
  "im angebot von amazon.de seit",
  "disponible sur amazon.fr depuis",
  "disponible en amazon.es desde",
  "disponibile su amazon.it dal",
  "date de mise en ligne",
  "disponível na amazon.com.br desde",
];

const RANKING_LABELS = [
  "best seller", "ranking", "bestseller",
  "ランキング",
  "amazon bestseller-rang",
  "classement des meilleures ventes",
  "clasificación en los más vendidos",
  "posizione nella classifica bestseller",
];

function cleanBrand(text: string): string {
  let cleaned = text;
  for (const prefix of BRAND_PREFIXES) {
    if (cleaned.toLowerCase().startsWith(prefix.toLowerCase())) {
      cleaned = cleaned.slice(prefix.length);
      break;
    }
  }
  for (const suffix of BRAND_SUFFIXES) {
    if (cleaned.toLowerCase().endsWith(suffix.toLowerCase())) {
      cleaned = cleaned.slice(0, -suffix.length);
      break;
    }
  }
  return cleaned.trim();
}

function matchesAny(text: string, patterns: string[]): boolean {
  const lowerText = text.toLowerCase();
  return patterns.some(pattern => lowerText.includes(pattern.toLowerCase()));
}

let browser: Browser | null = null;

async function getBrowser(): Promise<Browser> {
  if (!browser) {
    browser = await chromium.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
  }
  return browser;
}

async function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractAsin(url: string): string {
  const patterns = [
    /\/dp\/([A-Z0-9]{10})/i,
    /\/gp\/product\/([A-Z0-9]{10})/i,
    /\/asin\/([A-Z0-9]{10})/i,
    /\/product\/([A-Z0-9]{10})/i,
  ];
  for (const pattern of patterns) {
    const match = url.match(pattern);
    if (match) return match[1];
  }
  return "";
}

function cleanText(text: string | null | undefined): string {
  if (!text) return "";
  return text
    .replace(/\s+/g, " ")
    .replace(/[\n\r\t]/g, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/var\s+\w+.*?;/g, "")
    .replace(/P\.when\(.*?\);/gs, "")
    .replace(/window\.\w+.*?;/g, "")
    .trim();
}

// ---------------------------------------------------------------------------
// In-page extraction
//
// extractProductInPage() and extractSearchInPage() run inside the browser via
// page.evaluate(). They are serialized and sent to the page, so they must stay
// self-contained: nothing declared outside their own body exists there.
//
// Everything is read in one pass on purpose. A locator read that matches
// nothing waits out Playwright's 30s timeout, and one that matches twice
// throws a strict-mode error - and Amazon renders several ids twice
// (#acrPopover, #acrCustomerReviewText, #sellerProfileTriggerId).
// ---------------------------------------------------------------------------

interface RawProduct {
  title: string;
  byline: string;
  price: string;
  originalPrice: string;
  discount: string;
  rating: string;
  ratingNumber: string;
  reviewCount: string;
  availability: string;
  isPrime: boolean;
  seller: string;
  mainImage: string;
  hiResImage: string;
  thumbnails: string[];
  features: string[];
  description: string;
  breadcrumbs: string[];
  specRows: [string, string][];
  bulletItems: string[];
  extraItems: string[];
}

interface RawSearchItem {
  asin: string;
  title: string;
  price: string;
  rating: string;
  reviewCount: string;
  image: string;
  isPrime: boolean;
  isBestSeller: boolean;
}

interface RawSearch {
  totalResults: string;
  items: RawSearchItem[];
}

function extractProductInPage(): RawProduct {
  // textContent minus inline <script>/<style> bodies and bidi marks.
  const text = (el: Element | null | undefined): string => {
    if (!el) return "";
    const clone = el.cloneNode(true) as Element;
    clone
      .querySelectorAll("script, style, noscript")
      .forEach((node) => node.remove());
    return (clone.textContent || "")
      .replace(/[\u200e\u200f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  };
  const first = (selector: string): Element | null =>
    document.querySelector(selector);
  const all = (selector: string): Element[] =>
    Array.from(document.querySelectorAll(selector));
  const isRendered = (el: Element): boolean => el.getClientRects().length > 0;
  // The "Customer Reviews" row repeats the star widget along with its script.
  const isReviewWidget = (el: Element): boolean =>
    !!el.querySelector(
      "#averageCustomerReviews, #acrPopover, .reviewCountTextLinkedHistogram"
    );
  // Newer layouts leave .a-offscreen empty and render the amount in
  // aria-hidden parts instead.
  const priceOf = (el: Element | null): string =>
    el
      ? text(el.querySelector(".a-offscreen")) ||
        text(el.querySelector('[aria-hidden="true"]'))
      : "";

  let price = priceOf(first(".priceToPay, .apexPriceToPay"));
  if (!price) {
    // Stay inside the product's own columns so a carousel price further down
    // the page is never mistaken for this product's price.
    const hasMainColumns = !!first(
      "#centerCol, #rightCol, #buybox, #apex_desktop"
    );
    const candidates = hasMainColumns
      ? all(
          "#centerCol .a-price, #rightCol .a-price, #buybox .a-price, #apex_desktop .a-price"
        )
      : all(".a-price");
    for (const el of candidates) {
      if (el.getAttribute("data-a-strike") === "true") continue;
      price = priceOf(el);
      if (price) break;
    }
  }
  if (!price) {
    price = text(
      first(
        "#priceblock_ourprice, #priceblock_dealprice, #corePrice_feature_div .a-price-whole"
      )
    );
  }

  const ratingEl = first("#acrPopover");

  let description =
    text(first("#productDescription")) ||
    text(first("#bookDescription_feature_div .a-expander-content")) ||
    text(first("#bookDescription_feature_div"));
  if (!description) {
    // Many listings only carry A+ ("From the manufacturer") content. Read it
    // as rendered text: its markup is mostly scripts, styles and hidden
    // carousel controls.
    const aplus = first("#aplus");
    if (aplus && isRendered(aplus)) {
      description = ((aplus as HTMLElement).innerText || "")
        .replace(/\s+/g, " ")
        .trim();
      const heading = text(aplus.querySelector("h2"));
      if (heading && description.startsWith(heading)) {
        description = description.slice(heading.length).trim();
      }
    }
  }

  const specSelectors = [
    "#productDetails_techSpec_section_1 tr",
    "#productDetails_detailBullets_sections1 tr",
    "#technicalSpecifications_section_1 tr",
    ".prodDetTable tr",
    "#productDetails_db_sections tr",
  ];
  const specRows: [string, string][] = [];
  for (const selector of specSelectors) {
    for (const row of all(selector)) {
      const th = row.querySelector("th");
      const td = row.querySelector("td");
      if (!th || !td || isReviewWidget(td)) continue;
      specRows.push([text(th), text(td)]);
    }
  }

  const mainImageEl = first("#landingImage, #imgBlkFront, #main-image");
  const landingImageEl = first("#landingImage");
  const merchantSelector =
    '[offer-display-feature-name="desktop-merchant-info"] .offer-display-feature-text-message';

  return {
    title: text(first("#productTitle")),
    byline: text(first("#bylineInfo")),
    price,
    originalPrice: text(
      first(".basisPrice .a-offscreen, #priceblock_listprice, .a-text-strike")
    ),
    discount: text(first(".savingsPercentage, #dealprice_savings_percentage")),
    rating:
      (ratingEl && ratingEl.getAttribute("title")) ||
      text(first("#averageCustomerReviews .a-icon-alt")),
    ratingNumber: text(first("#acrPopover .a-color-base")),
    reviewCount: text(first("#acrCustomerReviewText")),
    availability: text(first("#availability")),
    isPrime: all(
      "#prime-badge, #prime-icon, #apex_desktop .a-icon-prime, #buybox .a-icon-prime"
    ).some(isRendered),
    seller:
      text(first(merchantSelector)) ||
      text(first("#sellerProfileTriggerId")) ||
      text(first("#merchant-info")),
    mainImage: (mainImageEl && mainImageEl.getAttribute("src")) || "",
    hiResImage:
      (landingImageEl && landingImageEl.getAttribute("data-old-hires")) || "",
    thumbnails: all("#altImages img")
      .slice(0, 5)
      .map((img) => img.getAttribute("src") || ""),
    features: all("#feature-bullets li span.a-list-item").map(text),
    description,
    breadcrumbs: all("#wayfinding-breadcrumbs_feature_div li a").map(text),
    specRows,
    bulletItems: all(
      "#detailBullets_feature_div li, #productDetails_detailBullets_sections1 li"
    )
      .filter((li) => !isReviewWidget(li))
      .map(text),
    extraItems: all(
      "#productDetails_expanderTables_dep498 tr, #detailBulletsWrapper_feature_div li"
    )
      .filter((el) => !isReviewWidget(el))
      .map(text),
  };
}

function extractSearchInPage(maxResults: number): RawSearch {
  // textContent minus inline <script>/<style> bodies and bidi marks.
  const text = (el: Element | null | undefined): string => {
    if (!el) return "";
    const clone = el.cloneNode(true) as Element;
    clone
      .querySelectorAll("script, style, noscript")
      .forEach((node) => node.remove());
    return (clone.textContent || "")
      .replace(/[\u200e\u200f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  };
  const countFrom = (value: string): string => {
    const match = value.match(/\d[\d.,\s]*\d|\d/);
    return match ? match[0].trim() : "";
  };

  const totalSelectors = [
    '[data-component-type="s-result-info-bar"] h2',
    ".s-result-count",
    '[data-component-type="s-result-info-bar"] .s-breadcrumb',
    ".sg-col-inner h1",
  ];
  let totalResults = "";
  for (const selector of totalSelectors) {
    totalResults = text(document.querySelector(selector));
    if (totalResults) break;
  }

  const items: RawSearchItem[] = [];
  const cards = Array.from(
    document.querySelectorAll('[data-component-type="s-search-result"]')
  );
  for (const item of cards) {
    if (items.length >= maxResults) break;

    const asin = item.getAttribute("data-asin") || "";
    // The title <h2> sits inside the product link (older layouts put the link
    // inside the <h2>).
    const title = text(
      item.querySelector("a h2") ||
        item.querySelector("h2 a") ||
        item.querySelector("h2") ||
        item.querySelector(".a-link-normal .a-text-normal")
    );
    if (!asin || !title) continue;

    const priceEl = item.querySelector(".a-price");
    const price = priceEl
      ? text(priceEl.querySelector(".a-offscreen")) ||
        text(priceEl.querySelector('[aria-hidden="true"]'))
      : "";

    // The count link carries the exact number in aria-label ("20,601
    // ratings"); its visible text is abbreviated ("(20.6K)").
    let reviewCount = "";
    const reviewLinks = Array.from(
      item.querySelectorAll(
        '[data-cy="reviews-block"] a, a[href*="customerReviews"]'
      )
    ).filter((link) => !link.classList.contains("a-popover-trigger"));
    for (const link of reviewLinks) {
      reviewCount =
        countFrom(link.getAttribute("aria-label") || "") ||
        text(link).replace(/[()]/g, "").trim();
      if (reviewCount) break;
    }

    // .a-badge-text on its own also matches deal and "Amazon's Choice" badges.
    const isBestSeller =
      !!item.querySelector(
        '.a-badge[id$="-best-seller"], [data-component-props*="best-seller"]'
      ) ||
      Array.from(item.querySelectorAll(".a-badge-text")).some((badge) =>
        /best\s?seller/i.test(badge.textContent || "")
      );

    const imageEl = item.querySelector(".s-image");
    items.push({
      asin,
      title,
      price,
      rating: text(item.querySelector('i[class*="a-icon-star"] .a-icon-alt')),
      reviewCount,
      image: (imageEl && imageEl.getAttribute("src")) || "",
      isPrime: !!item.querySelector(".a-icon-prime"),
      isBestSeller,
    });
  }

  return { totalResults, items };
}

// "(20,601)" or "20,601 ratings" -> "20,601"
function extractCount(text: string): string {
  const match = text.match(/\d[\d.,\s]*\d|\d/);
  return match ? match[0].trim() : "";
}

// Stores one spec and keeps the dedicated fields (dimensions, weight, date,
// rank) in sync with it, whichever page section the spec came from.
function addSpec(
  result: ProductData,
  rawKey: string,
  rawValue: string,
  overwrite: boolean
): void {
  const key = cleanText(rawKey);
  const value = cleanText(rawValue);
  if (!key || !value || key === value || value.includes("P.when")) return;
  if (!overwrite && result.specs[key]) return;

  result.specs[key] = value;

  const lowerKey = key.toLowerCase();
  if (
    lowerKey.includes("dimension") &&
    (!lowerKey.includes("package") || !result.productDimensions)
  ) {
    result.productDimensions = value;
  }
  // "Item Weight" is the usual label; package or shipping weight only fills
  // a gap.
  if (
    lowerKey.includes("weight") &&
    (lowerKey.includes("item") || !result.weight)
  ) {
    result.weight = value;
  }
  if (matchesAny(key, DATE_LABELS)) {
    result.dateFirstAvailable = value;
  }
  if (matchesAny(key, RANKING_LABELS)) {
    result.bestSellerRank = value;
  }
}

async function scrapeAmazonProduct(url: string): Promise<ProductData> {
  const locale = getLocaleFromUrl(url);
  const result: ProductData = {
    url,
    asin: extractAsin(url),
    title: "",
    price: "",
    originalPrice: "",
    discount: "",
    currency: "",
    brand: "",
    seller: "",
    category: "",
    description: "",
    features: [],
    specs: {},
    images: [],
    rating: "",
    ratingValue: 0,
    reviewCount: "",
    availability: "",
    isPrime: false,
    productDimensions: "",
    weight: "",
    dateFirstAvailable: "",
    bestSellerRank: "",
  };

  let page: Page | null = null;

  try {
    const browserInstance = await getBrowser();
    page = await browserInstance.newPage();

    await page.setExtraHTTPHeaders({
      "Accept-Language": locale.acceptLanguage,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    });

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await delay(2000);

    const captchaPresent = await page
      .locator('input[name="captchacharacters"]')
      .isVisible()
      .catch(() => false);
    if (captchaPresent) {
      result.error = "CAPTCHA detected - please try again later";
      return result;
    }

    const raw = await page.evaluate(extractProductInPage);

    result.title = cleanText(raw.title);
    result.brand = cleanBrand(cleanText(raw.byline));
    result.price = cleanText(raw.price);
    result.originalPrice = cleanText(raw.originalPrice);
    result.discount = cleanText(raw.discount);

    if (result.price) {
      if (result.price.includes("¥") || result.price.includes("￥")) {
        result.currency = "JPY";
      } else if (result.price.includes("£")) {
        result.currency = "GBP";
      } else if (result.price.includes("€")) {
        result.currency = "EUR";
      } else if (result.price.includes("₹")) {
        result.currency = "INR";
      } else if (result.price.includes("R$")) {
        result.currency = "BRL";
      } else if (result.price.includes("₺")) {
        result.currency = "TRY";
      } else if (result.price.includes("zł")) {
        result.currency = "PLN";
      } else if (result.price.includes("kr")) {
        result.currency = "SEK";
      } else if (result.price.includes("$")) {
        result.currency = locale.currency;
      } else {
        result.currency = locale.currency;
      }
    }

    result.rating = cleanText(raw.rating);
    // Prefer the bare number shown next to the stars; the title text puts the
    // scale first in some locales ("5つ星のうち4.3").
    const ratingNumber = parseFloat(raw.ratingNumber.replace(",", "."));
    if (!Number.isNaN(ratingNumber)) {
      result.ratingValue = ratingNumber;
    } else {
      const ratingMatch = result.rating.match(/(\d+\.?\d*)/);
      if (ratingMatch) {
        result.ratingValue = parseFloat(ratingMatch[1]);
      }
    }
    result.reviewCount = extractCount(cleanText(raw.reviewCount));

    result.availability = cleanText(raw.availability);
    result.isPrime = raw.isPrime;
    result.seller = cleanText(raw.seller);

    if (raw.mainImage && !raw.mainImage.includes("data:image")) {
      result.images.push(raw.mainImage);
    }
    if (raw.hiResImage && !result.images.includes(raw.hiResImage)) {
      result.images.unshift(raw.hiResImage);
    }
    for (const src of raw.thumbnails) {
      if (src && !src.includes("data:image") && !src.includes("icon")) {
        const largeUrl = src.replace(/\._.*_\./, "._AC_SL1500_.");
        if (!result.images.includes(largeUrl)) {
          result.images.push(largeUrl);
        }
      }
    }

    for (const feature of raw.features) {
      const text = cleanText(feature);
      if (
        text &&
        text.length > 5 &&
        !text.toLowerCase().includes("click here")
      ) {
        result.features.push(text);
      }
    }

    result.description = cleanText(raw.description);

    result.category = raw.breadcrumbs
      .map((crumb) => cleanText(crumb))
      .filter(Boolean)
      .join(" > ");

    for (const [key, value] of raw.specRows) {
      addSpec(result, key, value, true);
    }
    for (const item of raw.bulletItems) {
      const colonIndex = item.indexOf(":");
      if (colonIndex > 0) {
        addSpec(
          result,
          item.substring(0, colonIndex),
          item.substring(colonIndex + 1),
          true
        );
      }
    }
    for (const item of raw.extraItems) {
      const colonIndex = item.indexOf(":");
      if (colonIndex > 0) {
        addSpec(
          result,
          item.substring(0, colonIndex),
          item.substring(colonIndex + 1),
          false
        );
      }
    }

    // Safety net: drop anything that still looks like leaked script, or is
    // too long to be a spec.
    const scriptLike = /P\.when\(|window\.\w|\bvar\s+\w+\s*=|\bfunction\s*\(/;
    for (const [key, value] of Object.entries(result.specs)) {
      if (scriptLike.test(value) || value.length > 500) {
        delete result.specs[key];
      }
    }
  } catch (error) {
    result.error = `Error scraping: ${
      error instanceof Error ? error.message : String(error)
    }`;
  } finally {
    if (page) {
      await page.close().catch(() => {});
    }
  }

  return result;
}

async function searchAmazon(
  query: string,
  domain: string = "amazon.com",
  maxResults: number = 10
): Promise<SearchResults> {
  const locale = LOCALE_MAP[domain] || LOCALE_MAP["amazon.com"];
  const result: SearchResults = {
    query,
    totalResults: "",
    results: [],
  };

  let page: Page | null = null;

  try {
    const browserInstance = await getBrowser();
    page = await browserInstance.newPage();

    await page.setExtraHTTPHeaders({
      "Accept-Language": locale.acceptLanguage,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
      "User-Agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    });

    await page.setViewportSize({ width: 1920, height: 1080 });

    const searchUrl = `https://${domain}/s?k=${encodeURIComponent(query)}`;
    await page.goto(searchUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    await delay(2000);

    const captchaPresent = await page
      .locator('input[name="captchacharacters"]')
      .isVisible()
      .catch(() => false);
    if (captchaPresent) {
      result.error = "CAPTCHA detected - please try again later";
      return result;
    }

    const raw = await page.evaluate(extractSearchInPage, maxResults);

    result.totalResults = cleanText(raw.totalResults);

    // Sponsored results only expose an ad-redirect href (/sspa/click...), so
    // the product link is built from the ASIN instead.
    const host = domain.replace(/^www\./, "");
    for (const item of raw.items) {
      result.results.push({
        asin: item.asin,
        title: cleanText(item.title),
        url: `https://www.${host}/dp/${item.asin}`,
        price: cleanText(item.price),
        rating: cleanText(item.rating),
        reviewCount: item.reviewCount,
        image: item.image,
        isPrime: item.isPrime,
        isBestSeller: item.isBestSeller,
      });
    }
  } catch (error) {
    result.error = `Error searching: ${
      error instanceof Error ? error.message : String(error)
    }`;
  } finally {
    if (page) {
      await page.close().catch(() => {});
    }
  }

  return result;
}

async function scrapeMultipleProducts(urls: string[]): Promise<ProductData[]> {
  const results: ProductData[] = [];

  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    console.error(`Scraping ${i + 1}/${urls.length}: ${url}`);

    const result = await scrapeAmazonProduct(url);
    results.push(result);

    if (i < urls.length - 1) {
      await delay(3000 + Math.random() * 2000);
    }
  }

  return results;
}

const server = new Server(
  {
    name: "amazon-scraper",
    version: "1.0.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "scrape_amazon_product",
        description:
          "Scrape detailed product information from any Amazon product URL. Returns comprehensive data including title, price, brand, all specs, features, images, ratings, availability, and more. Works with any Amazon domain (JP, US, UK, etc.) and any product category.",
        inputSchema: {
          type: "object",
          properties: {
            url: {
              type: "string",
              description:
                "Full Amazon product URL (e.g., https://www.amazon.com/dp/B0XXXXXXXX). Works with any Amazon domain.",
            },
          },
          required: ["url"],
        },
      },
      {
        name: "scrape_amazon_batch",
        description:
          "Scrape multiple Amazon products at once. Includes automatic delays to avoid rate limiting. Returns an array of detailed product data.",
        inputSchema: {
          type: "object",
          properties: {
            urls: {
              type: "array",
              items: { type: "string" },
              description: "Array of Amazon product URLs to scrape",
            },
          },
          required: ["urls"],
        },
      },
      {
        name: "search_amazon",
        description:
          "Search for products on Amazon. Returns a list of matching products with basic info (title, price, rating, Prime status). Use this to find products before scraping detailed info.",
        inputSchema: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search query (e.g., 'gaming monitor 27 inch')",
            },
            domain: {
              type: "string",
              description:
                "Amazon domain (default: amazon.com). Supported: amazon.com, amazon.co.uk, amazon.de, amazon.fr, amazon.co.jp, amazon.ca, amazon.com.au, amazon.es, amazon.it, amazon.nl, amazon.com.br, amazon.com.mx, amazon.in, amazon.sg, amazon.ae, amazon.sa, amazon.se, amazon.pl, amazon.com.tr, amazon.eg",
              default: "amazon.com",
            },
            maxResults: {
              type: "number",
              description:
                "Maximum number of results to return (default: 10, max: 20)",
              default: 10,
            },
          },
          required: ["query"],
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "scrape_amazon_product") {
      const { url } = args as { url: string };
      const result = await scrapeAmazonProduct(url);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    }

    if (name === "scrape_amazon_batch") {
      const { urls } = args as { urls: string[] };
      const results = await scrapeMultipleProducts(urls);
      return {
        content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
      };
    }

    if (name === "search_amazon") {
      const {
        query,
        domain = "amazon.co.jp",
        maxResults = 10,
      } = args as {
        query: string;
        domain?: string;
        maxResults?: number;
      };
      const results = await searchAmazon(
        query,
        domain,
        Math.min(maxResults, 20)
      );
      return {
        content: [{ type: "text", text: JSON.stringify(results, null, 2) }],
      };
    }

    return {
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
      isError: true,
    };
  } catch (error) {
    return {
      content: [
        {
          type: "text",
          text: `Error: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ],
      isError: true,
    };
  }
});

process.on("SIGINT", async () => {
  if (browser) await browser.close();
  process.exit(0);
});

process.on("SIGTERM", async () => {
  if (browser) await browser.close();
  process.exit(0);
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("Amazon Scraper MCP v1.0.0 running on stdio");
}

main().catch(console.error);
