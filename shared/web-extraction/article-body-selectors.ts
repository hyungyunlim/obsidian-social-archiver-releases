/**
 * Article-body selectors for sites Defuddle's auto-detection over-reaches on.
 *
 * Used by every surface that runs Defuddle: the extension's in-page clip/reader
 * extraction and the Worker's server-side web archive.
 *
 * Defuddle picks the main content element by scoring known entry points
 * (`article`, `main`, `.post-content`, …). Korean news outlets wrap the story
 * in a container none of those match, so scoring settles on `<main>` or
 * `<body>` and the ranking rails ("많이 본 뉴스"), tag rows, series lists and
 * footer link lists come along — the junk that renders under the article in
 * reader mode. Naming the real container short-circuits scoring entirely.
 *
 * Measured 2026-08-03 (markdown length, auto → selector; every one ends on the
 * article's real last sentence): edaily 17.6k → 0.9k, mk 13.6k → 0.7k,
 * donga 6.5k → 1.2k, khan 1.3k → 0.5k, ytn 1.8k → 1.0k, yna 2.7k → 2.3k,
 * hani 3.2k → 2.1k. joongang/hankyung already extracted correctly and are
 * listed only to pin them against a redesign.
 *
 * Host-keyed rather than a blind selector probe on purpose: class names like
 * `.news_body` and `.article-text` are common enough elsewhere that probing
 * them globally could truncate an unrelated site's article. A selector that
 * stops matching costs nothing — Defuddle falls back to auto-detection when
 * `contentSelector` finds no element.
 *
 * Community boards fail the same scoring the other way: a post whose body is
 * only images — the norm on theqoo, inven, dcinside — scores near zero on
 * text, so the board's own post-list table or the site footer wins and the
 * archive becomes a list of unrelated thread titles with none of the post's
 * images. Naming the container is only half the fix there: Defuddle's public
 * `parse()` retries whenever a result has under 50 words and one of those
 * retries substitutes its own selector, so the Worker also deletes everything
 * outside this container before parsing (`narrowBodyToContent`).
 *
 * Measured 2026-08-20, auto → selector, one live post per board: theqoo
 * 0 → 20 post images (was the 27-row board list), inven footer → the post,
 * bobaedream/dcinside/todayhumor/pann sitewide navigation → the post. clien,
 * ruliweb and fmkorea were left out because that check used text posts; their
 * image posts archived menus and sidebars until they were added (fmkorea
 * 2026-11-20, the rest 2026-11-30). Measure a board with an image post.
 *
 * To add an outlet: open one of its articles, find the element wrapping only
 * the story text, and add `'<registrable host>': '<selector>'`.
 */
const ARTICLE_BODY_SELECTORS: Record<string, string> = {
  // ── News outlets ────────────────────────────────────────────────────────
  'donga.com': 'section.news_view',
  // Daum News view — the translation-widget language list and the bottom
  // article rail live outside the article container.
  'v.daum.net': '.article_view',
  'edaily.co.kr': '.news_body',
  'hani.co.kr': '.article-text',
  'hankyung.com': '#articletxt',
  'joongang.co.kr': '#article_body',
  'khan.co.kr': '#articleBody',
  'mk.co.kr': '.news_cnt_detail_wrap',
  'yna.co.kr': '.story-news',
  'ytn.co.kr': '#CmAdContent',

  // Measured 2026-08-20, auto → selector, one live article each. The junk cut
  // is the "관련기사"/"많이 본" link rails — effectively ads — plus reporter
  // profiles and ranking lists: thelec 1,002 → 673 words, kmib 1,625 → 723,
  // newsis 3,402 → ~400 (the rail dwarfed the article), asiae 1,411 → 872,
  // segye 1,382 → 385. heraldcorp already extracts correctly and
  // chosun/news1 render client-side (Tier 2 territory), so none are listed.
  'asiae.co.kr': '#txt_area',
  'etnews.com': '#articleBody',
  'gqkorea.co.kr': '.contt',
  'kmib.co.kr': '#articleBody',
  'mediatoday.co.kr': '#article-view-content-div',
  'newsis.com': '.viewer',
  // Three templates on one brand: the 2025 desktop article, the photo pages
  // (whose FIRST .at_contents is a header wrapper — hence the parent-scoped
  // selectors), and the star.ohmynews.com vertical.
  'ohmynews.com': '.atc_view2025 .at_contents, .article_view .at_contents, .atc-text',
  'sedaily.com': '#article-body',
  'segye.com': '#article_txt',
  // 시사IN (measured 2026-11-04): the same ndsoft CMS as mediatoday and thelec.
  // Its "함께 볼 기사" box sits inside this container (strip table below).
  'sisain.co.kr': '#article-view-content-div',
  'thelec.kr': '#article-view-content-div',
  'zdnet.co.kr': '#articleBody',

  // ── Paywalled publishers (a subscriber's page) ──────────────────────────
  // Measured 2026-11-03 on a signed-in page. Bloomberg appends the next story
  // under the article as the reader scrolls (infinite scroll), and auto-
  // detection takes the whole <main>, next story included: 735 words where
  // .body-content gives 355. The first .body-content is the story's own body
  // (news and opinion alike); on an opinion piece Defuddle's count through it
  // equals the story's own (872).
  'bloomberg.com': '.body-content',
  // Measured 2026-11-03 on two signed-in pages (standard and cover-leader
  // templates). The body section has no id and only hashed classes; its
  // paragraphs are the page's only p[data-component="paragraph"]. On a
  // replica of that DOM, auto-detection also kept the rubric, the hero and
  // the edition footer. The registry's contentSelector is the same string.
  'economist.com': 'section:has(p[data-component="paragraph"])',
  // Measured 2026-11-03 on two signed-in pages (news and opinion templates).
  // The page's only <section> holds the two preview paragraphs directly and
  // the rest in its `.paywall` child; classes are hashed. Its text is 804
  // words where the meta word count says 725 (captions, one "Advertisement").
  // The registry's contentSelector is the same string.
  'wsj.com': 'section:has(p[data-type="paragraph"])',
  // Measured 2026-11-03 on a member's page. The JSON-LD marks `.article` as
  // the paywalled part; the reader comments (#coffeechat) and the "함께 읽기
  // 좋은 노트" rail sit outside it. The registry's contentSelector is the
  // same string.
  'longblack.co': 'article.article',

  // ── Community boards (measured 2026-08-20, one live post each) ──────────
  // arca.live sits behind a Cloudflare challenge, so the Worker only ever
  // reaches it through a Tier 2 render; the selector serves that and the
  // extension's clip.
  'arca.live': '.article-content',
  'bobaedream.co.kr': '.bodyCont',
  // Two halves, one entry: the first pins the synthetic page the Worker
  // rebuilds from __data.json (the real HTML 403s behind Cloudflare); the
  // second is the live DOM's one stable id — named "economy" on every board,
  // it is a fixed component id, not the board slug (verified on free and
  // economy posts, 2026-08-24) — which gives the extension's reader/clip a
  // body the SvelteKit class soup otherwise denies it.
  'damoang.net': 'article[itemprop="articleBody"], #economy-post-content',
  // Korean Blind only. The US site at the same host is a different app
  // whose auto-detection is already clean, and it has no #contentArea —
  // a selector that matches nothing costs nothing.
  'teamblind.com': '#contentArea',
  // `.xe_content` alone also matches every comment; the article is scoped.
  'fmkorea.com': '.rd_body article',
  'inven.co.kr': '#powerbbsContent',
  'pann.nate.com': '#contentArea',
  'dcinside.com': '.write_div',
  // Image-only posts again: the "오늘의 HIT 30" rail outscores the post.
  'etoland.co.kr': '.view-content',
  'theqoo.net': 'article[itemprop="articleBody"]',
  'todayhumor.co.kr': '.viewContent',
  // Image posts, measured 2026-11-30 (the 08-20 check used text posts and
  // left these out): clien's 사진게시판 archived the site menu, ruliweb's
  // best archived the board menu or only the title, instiz the fan-vote bar
  // and a rail of other posts, mlbpark's bullpen the ad rail. Same markup on
  // the mobile hosts.
  'clien.net': '.post_article',
  'ruliweb.com': '.view_content',
  'instiz.net': '#memo_content_1',
  'mlbpark.donga.com': '#contentDetail',
  // Desktop, then the m. site (its page script text was archived as the post).
  'ppomppu.co.kr': '.board-contents, #KH_Content',
};

/**
 * Clutter that lives INSIDE the article container, where the body selector
 * cannot cut it: mediatoday nests its "관련기사" block in the content div
 * (thelec, on the same CMS, keeps it outside), and zdnet drops a related-news
 * box mid-body. Deleted before Defuddle parses; a heading whose entire text is
 * "관련기사" is dropped with it, because zdnet's sits outside the box it
 * labels.
 */
const ARTICLE_STRIP_SELECTORS: Record<string, string> = {
  // GQ nests its 관련기사 block inside the article container.
  'gqkorea.co.kr': '.relate_group',
  // 중앙일보 drops ad slots between paragraphs (measured 2026-11-06):
  // `div.ad_wrap#ad_art_content_mid` holds an "ADVERTISEMENT" label and the
  // ad iframe, and the label landed in every clip as `<p>ADVERTISEMENT</p>`.
  'joongang.co.kr': '.ad_wrap',
  'mediatoday.co.kr': 'article.relation',
  // NYT ad slots (measured 2026-11-06): each `div#story-ad-N-wrapper` (and
  // #top-, #bottom-, #pp_edpick-wrapper) holds an "Advertisement" label, a
  // "SKIP ADVERTISEMENT" link to `#after-…` and the ad. Defuddle kept the
  // label and the link, a dozen of each per article in the reader.
  'nytimes.com': 'div[id$="-wrapper"]:has(> a[href^="#after-"])',
  // The star vertical nests its donation box + tag row inside the body.
  'ohmynews.com': '.arc-bottom-wrap',
  // 시사IN nests its "함께 볼 기사" box mid-body.
  'sisain.co.kr': '#innerRelate',
  // instiz ends the post with its heart-vote button; its count landed as "**2**".
  'instiz.net': '.fan-option-button-group',
  'zdnet.co.kr': '.news_box',
};

/**
 * The entry for `hostname` or any parent domain of it (`www.`, `m.`, `n.`).
 * The longest key wins, so `mlbpark.donga.com` is not read as donga.com news.
 */
function selectorForHost(table: Record<string, string>, hostname: string): string | undefined {
  const host = hostname.toLowerCase();
  let best: string | undefined;
  for (const site of Object.keys(table)) {
    if ((host === site || host.endsWith(`.${site}`)) && site.length > (best?.length ?? 0)) best = site;
  }
  return best === undefined ? undefined : table[best];
}

/** Selector of in-body clutter to delete for `hostname`, or undefined. */
export function articleStripSelectorForHost(hostname: string): string | undefined {
  return selectorForHost(ARTICLE_STRIP_SELECTORS, hostname);
}

/**
 * Selector to hand Defuddle as `contentSelector`, or undefined to let it
 * auto-detect.
 */
export function articleBodySelectorForHost(hostname: string): string | undefined {
  return selectorForHost(ARTICLE_BODY_SELECTORS, hostname);
}

interface ClutterParent {
  insertBefore(node: unknown, before: unknown): unknown;
  nextSibling: RemovableNode | null;
  parentNode: ClutterParent | null;
}

interface RemovableNode {
  parentNode: ClutterParent | null;
  nextSibling: RemovableNode | null;
  remove(): void;
}

interface DigestRule extends RemovableNode {
  nextElementSibling: { tagName: string; textContent: string | null } | null;
}

interface DigestBody extends ClutterParent {
  textContent: string | null;
  querySelectorAll(selector: string): Iterable<DigestRule>;
}

interface ClutterDocument {
  querySelector(selector: string): DigestBody | null;
  querySelectorAll(selector: string): Iterable<RemovableNode>;
}

/**
 * A New York Times newsletter issue ("You're reading The World newsletter.")
 * follows its essay with a digest of other stories: a rule, then an all-caps
 * label (MORE TOP NEWS, OTHER NEWS, RECIPE, TIME TO PLAY…), mostly links.
 * The server archive already cuts the markdown there
 * (workers/src/utils/newsletter-digest.ts); this is the same cut on the live
 * DOM for the reader and clips: the rule and everything after it, to the end
 * of the article body. Measured on The World, 2026-11-06.
 */
const NYT_HOST = /(?:^|\.)nytimes\.com$/i;
const NEWSLETTER_LEAD = /You[’']re reading [^\n]{1,80}? newsletter\b/i;
const DIGEST_LABEL = /^[^a-z]*[A-Z][^a-z]*$/;

function newsletterDigestNodes(document: ClutterDocument, hostname: string): RemovableNode[] {
  if (!NYT_HOST.test(hostname)) return [];
  const body = document.querySelector('section[name="articleBody"]');
  if (!body || !NEWSLETTER_LEAD.test(body.textContent ?? '')) return [];
  for (const rule of body.querySelectorAll('hr')) {
    const label = rule.nextElementSibling;
    if (!label || !/^h[2-4]$/i.test(label.tagName) || !DIGEST_LABEL.test(label.textContent?.trim() ?? '')) continue;
    // The rule and its later siblings, then each ancestor's later siblings.
    const tail: RemovableNode[] = [];
    let sibling: RemovableNode | null = rule;
    let parent = rule.parentNode;
    for (;;) {
      for (; sibling; sibling = sibling.nextSibling) tail.push(sibling);
      if (!parent || parent === body) return tail;
      sibling = parent.nextSibling;
      parent = parent.parentNode;
    }
  }
  return [];
}

/**
 * Remove this host's strip matches (in-body 관련기사 blocks, ad slots) and an
 * NYT newsletter's digest from a document, and return a function that puts
 * every node back exactly where it was.
 *
 * For the extension, which runs Defuddle against the LIVE page: a clone has no
 * `defaultView`, so parsing a stripped clone would change Defuddle's
 * hidden-element handling for every page. Removing before the synchronous
 * `parse()` and restoring right after mutates nothing the user can see — the
 * browser never paints mid-task. Restoration runs in reverse so an adjacent
 * removed sibling's anchor is already back in the tree.
 */
export function removeArticleClutterInPlace(document: ClutterDocument, hostname: string): () => void {
  const selector = articleStripSelectorForHost(hostname);
  const nodes = [
    ...(selector ? document.querySelectorAll(selector) : []),
    ...newsletterDigestNodes(document, hostname),
  ];

  const removed: Array<{ node: RemovableNode; parent: ClutterParent; next: unknown }> = [];
  for (const node of nodes) {
    if (!node.parentNode) continue;
    removed.push({ node, parent: node.parentNode, next: node.nextSibling });
    node.remove();
  }
  return () => {
    for (let i = removed.length - 1; i >= 0; i--) {
      const entry = removed[i]!;
      entry.parent.insertBefore(entry.node, entry.next);
    }
  };
}

interface PrepElement {
  remove?(): void;
  textContent?: string | null;
  getAttribute?(name: string): string | null;
  removeAttribute?(name: string): void;
  contains?(node: unknown): boolean;
  querySelectorAll?(selector: string): ArrayLike<PrepElement>;
  childNodes?: ArrayLike<unknown>;
  replaceWith?(...nodes: unknown[]): void;
}

interface PrepDocument {
  querySelector(selector: string): PrepElement | null;
  querySelectorAll(selector: string): Iterable<PrepElement> | ArrayLike<PrepElement>;
  body: { replaceChildren?(...nodes: unknown[]): void } | null;
}

/**
 * Delete everything outside the known article container before Defuddle looks.
 *
 * `contentSelector` alone is not binding: Defuddle's public `parse()` re-runs
 * extraction when the result has fewer than 50 words, and one of those retries
 * substitutes its own selector and keeps whichever attempt scored more words.
 * An image-only board post has zero, so the site footer or the board's own
 * post-list table wins and the archive becomes navigation. Cutting the body
 * down first leaves the retries nothing else to find.
 *
 * JSON-LD is carried over because it usually sits in `<body>`, and Defuddle
 * reads author/published/title out of it — minus its body text: Defuddle
 * swaps in schema.org `articleBody`/`text` whenever that has 1.5× the words
 * of what it extracted, which every image post loses to. With the container
 * pinned that text can only be worse; dcinside's 실시간 베스트 fills it with
 * the gallery's description (2026-11-30).
 *
 * Measured no-op on the text-heavy hosts already in the table (donga, mk,
 * hani, yna extract byte-identical markup, author and published with and
 * without this), so it runs for every listed host rather than only the sparse
 * ones — one behaviour beats a word-count threshold that mirrors Defuddle's.
 */
export function narrowBodyToContent(document: PrepDocument, selector: string): void {
  const content = document.querySelector(selector);
  const body = document.body;
  if (!content || typeof body?.replaceChildren !== 'function') return;

  const schema = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).filter(
    (node) => !content.contains?.(node)
  );
  schema.forEach(dropSchemaBodyText);
  body.replaceChildren(...schema, content);
}

/** Delete every `articleBody`/`text` string in a JSON-LD block; unparseable blocks stay as they are. */
function dropSchemaBodyText(node: PrepElement): void {
  let data: unknown;
  try {
    data = JSON.parse(node.textContent ?? '');
  } catch {
    return;
  }
  let changed = false;
  const visit = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) return value.forEach(visit);
    const record = value as Record<string, unknown>;
    for (const key of ['articleBody', 'text']) {
      if (typeof record[key] === 'string') {
        delete record[key];
        changed = true;
      }
    }
    Object.values(record).forEach(visit);
  };
  visit(data);
  if (changed) node.textContent = JSON.stringify(data);
}

/**
 * Delete in-body clutter the container selector cannot cut — related-article
 * boxes some sites nest INSIDE the article (mediatoday, zdnet). Any heading
 * that reads exactly "관련기사" goes with them: zdnet's sits as a bare sibling
 * outside the box it labels, and no article's own heading is that string.
 */
export function stripArticleClutter(document: PrepDocument, selector: string | undefined): void {
  if (selector) {
    for (const node of Array.from(document.querySelectorAll(selector))) node.remove?.();
  }
  for (const heading of Array.from(document.querySelectorAll('h1,h2,h3,h4,h5,h6'))) {
    if (/^관련\s*기사$/.test(heading.textContent?.trim() ?? '')) heading.remove?.();
  }
}

/**
 * Clear image alts that only repeat the article title. Defuddle collapses
 * adjacent images sharing an alt as a lazy-load placeholder + real pair, so a
 * board that slices one tall screenshot into several images and stamps every
 * slice with the post title (fmkorea's `auto_insert`) keeps only the first and
 * last. An alt equal to the title says nothing the heading does not.
 */
export function clearTitleAltsInPlace(document: PrepDocument): void {
  const title = document.querySelector('meta[property="og:title"]')?.getAttribute?.('content')?.trim();
  if (!title) return;
  for (const img of Array.from(document.querySelectorAll('img[alt]'))) {
    const alt = img.getAttribute?.('alt')?.trim();
    // instiz appends its site name: "<title> | 인스티즈" (2026-11-30).
    if (alt === title || alt?.startsWith(`${title} |`)) img.removeAttribute?.('alt');
  }
}

/**
 * Cut a throwaway document down to this host's article container: everything
 * outside it, the in-body clutter inside it, and title-only image alts.
 * Returns the selector to hand Defuddle, or undefined for hosts without one.
 * When the page lacks the container only the narrowing is skipped, and
 * Defuddle falls back to auto-detection.
 */
export function prepareArticleContainer(document: PrepDocument, hostname: string): string | undefined {
  const selector = articleBodySelectorForHost(hostname);
  if (!selector) return undefined;
  narrowBodyToContent(document, selector);
  stripArticleClutter(document, articleStripSelectorForHost(hostname));
  clearTitleAltsInPlace(document);
  unwrapImageSpansInPlace(document, selector);
  return selector;
}

/**
 * Defuddle replaces every `span` holding an image with that one image unless
 * the span has a block child — a rule for single-image wrappers that deletes
 * a body an editor wrapped in `<span style="font-size:…">`: instiz kept 1 of
 * 2 images (2026-11-30), and text beside the image goes too. Unwrap the spans
 * that hold more than a lone image; lone-image wrappers stay as Defuddle
 * expects them.
 */
export function unwrapImageSpansInPlace(document: PrepDocument, selector: string): void {
  const content = document.querySelector(selector);
  for (const span of Array.from(content?.querySelectorAll?.('span') ?? [])) {
    const images = span.querySelectorAll?.('img').length ?? 0;
    if (images > 1 || (images === 1 && span.textContent?.trim())) {
      span.replaceWith?.(...Array.from(span.childNodes ?? []));
    }
  }
}

/**
 * For the extension, which parses the LIVE page: a detached copy prepared
 * exactly as the Worker prepares its fetched page, or null when the host has
 * no container or this page lacks it (then the live page is parsed as before).
 *
 * The copy has no `defaultView`, which turns off Defuddle's computed-style
 * checks — the mode the Worker's LinkedOM parse always runs in, so both lanes
 * read these hosts the same way. A document without a browsing context loads
 * no images and runs no scripts, so the copy costs nothing beyond the clone.
 */
export function preparedContainerCopy<D extends PrepDocument & { cloneNode(deep?: boolean): unknown }>(
  document: D,
  hostname: string
): D | null {
  const selector = articleBodySelectorForHost(hostname);
  if (!selector || !document.querySelector(selector)) return null;
  const copy = document.cloneNode(true) as D;
  prepareArticleContainer(copy, hostname);
  return copy;
}
