import {
  type Chapter,
  ChapterLayout,
  type ChapterResult,
  ChapterState,
  ContentType,
  type Context,
  definePlugin,
  delay,
  type Details,
  HomepageType,
  InputType,
  NekoriEvents,
  type Values,
  type Work,
  WorkStatus,
} from '@nekori/api/plugin';
import { load as loadCheerio } from 'cheerio';

const CATEGORIES = [
  {
    label: '全部分类（最新更新） (All Categories - Latest Updates)',
    value: '0-0',
  },
  { label: '玄幻奇幻 (Fantasy)', value: '1-8' },
  { label: '都市青春 (Urban & Youth)', value: '1-27' },
  { label: '灵异未知 (Supernatural & Mystery)', value: '1-1' },
  { label: '历史军事 (History & Military)', value: '1-30' },
  { label: '科幻无限 (Science Fiction)', value: '1-6' },
  { label: '游戏竞技 (Games & Esports)', value: '1-3' },
  { label: '仙侠武侠 (Xianxia & Wuxia)', value: '1-5' },
  { label: '免费同人 (Free Fan Fiction)', value: '1-24' },
  { label: '女频 (Female-Oriented)', value: '2-11' },
];

const IP_TAGS = [
  { label: 'fate (Fate)', value: '81' },
  { label: '型月 (Type-Moon)', value: '37' },
  { label: '明日方舟 (Arknights)', value: '157' },
  { label: '星穹铁道 (Honkai: Star Rail)', value: '169' },
  { label: '奥特曼 (Ultraman)', value: '85' },
  { label: '崩坏 (Honkai)', value: '156' },
  { label: '舰娘 (Kantai Collection)', value: '79' },
  { label: '俺春物 (My Teen Romantic Comedy SNAFU)', value: '76' },
  { label: '赛马娘 (Uma Musume)', value: '158' },
  { label: '路人女主 (Saekano)', value: '82' },
  { label: '幻想乡 (Gensokyo)', value: '10' },
  { label: '火影 (Naruto)', value: '53' },
  { label: '约会大作战 (Date A Live)', value: '74' },
  { label: '原神 (Genshin Impact)', value: '155' },
  { label: '游戏王 (Yu-Gi-Oh!)', value: '165' },
  { label: '假面骑士 (Kamen Rider)', value: '163' },
  { label: '魔禁 (A Certain Magical Index)', value: '75' },
  { label: '龙族 (Dragon Raja)', value: '52' },
  { label: '宝可梦 (Pokémon)', value: '166' },
  { label: 'RE0 (Re:Zero)', value: '78' },
  { label: '海贼王 (One Piece)', value: '83' },
  { label: '孤独摇滚 (Bocchi the Rock!)', value: '164' },
  { label: '战锤 (Warhammer)', value: '192' },
  { label: '绝区零 (Zenless Zone Zero)', value: '177' },
  { label: '特摄 (Tokusatsu)', value: '162' },
  { label: '一拳超人 (One-Punch Man)', value: '77' },
  { label: 'EVA (Evangelion)', value: '80' },
  { label: '樱花庄 (The Pet Girl of Sakurasou)', value: '84' },
  { label: '艾尔登法环 (Elden Ring)', value: '159' },
  { label: '死神 (Bleach)', value: '167' },
  { label: '龙女仆 (Miss Kobayashi’s Dragon Maid)', value: '87' },
  { label: '哈利波特 (Harry Potter)', value: '161' },
  { label: '白色相簿 (White Album)', value: '73' },
  { label: '咒术回战 (Jujutsu Kaisen)', value: '208' },
  { label: '魔兽 (Warcraft)', value: '28' },
  { label: 'mygo (MyGO!!!!!)', value: '204' },
  { label: '怪物猎人 (Monster Hunter)', value: '193' },
  {
    label: '地错 (Is It Wrong to Try to Pick Up Girls in a Dungeon?)',
    value: '207',
  },
  { label: '英雄无敌 (Heroes of Might and Magic)', value: '24' },
  { label: '鸣潮 (Wuthering Waves)', value: '197' },
  { label: '终末地 (Arknights: Endfield)', value: '200' },
  { label: '铠甲勇士 (Armor Hero)', value: '179' },
  { label: '一人之下 (The Outcast)', value: '183' },
  { label: '碧蓝航线 (Azur Lane)', value: '222' },
  { label: '狐妖小红娘 (Fox Spirit Matchmaker)', value: '180' },
  { label: '无敌少侠 (Invincible)', value: '202' },
  { label: 'JOJO (JoJo’s Bizarre Adventure)', value: '206' },
  { label: '秦时明月 (The Legend of Qin)', value: '178' },
  { label: '电锯人 (Chainsaw Man)', value: '205' },
  { label: 'Ben10 (Ben 10)', value: '201' },
];

const ATTRIBUTE_TAGS = [
  { label: '综漫 (Anime Crossover)', value: '54' },
  { label: '多女主 (Multiple Heroines)', value: '7' },
  { label: '无敌 (Overpowered Protagonist)', value: '41' },
  { label: '无限流 (Infinite Flow)', value: '16' },
  { label: '修罗场 (Love Rivalry)', value: '65' },
  { label: '同人 (Fan Fiction)', value: '23' },
  { label: '爽文 (Power Fantasy)', value: '2' },
  { label: '非人 (Non-Human Protagonist)', value: '72' },
  { label: '穿越 (Transmigration)', value: '4' },
  { label: '战斗 (Action)', value: '67' },
  { label: '种田 (Farming)', value: '3' },
  { label: '恋爱 (Romance)', value: '44' },
  { label: '克苏鲁 (Cthulhu Mythos)', value: '71' },
  { label: '轻小说 (Light Novel)', value: '6' },
  { label: '脑洞大开 (Wild Imagination)', value: '47' },
  { label: 'ACG (Anime, Comics & Games)', value: '15' },
  { label: '校园 (School Life)', value: '51' },
  { label: '爆笑 (Comedy)', value: '18' },
  { label: '魔法 (Magic)', value: '66' },
  { label: '科幻 (Science Fiction)', value: '56' },
  { label: '异世 (Another World)', value: '29' },
  { label: '机甲 (Mecha)', value: '21' },
  { label: '纯爱 (Pure Romance)', value: '60' },
  { label: '升级 (Leveling)', value: '14' },
  { label: '青春 (Youth)', value: '42' },
  { label: '重生 (Rebirth)', value: '5' },
  { label: '白学 (White Album Drama)', value: '38' },
  { label: '技术流 (Technical Protagonist)', value: '32' },
  { label: '治愈 (Healing)', value: '55' },
  { label: '卡牌 (Cards)', value: '45' },
  { label: '网游 (Online Game)', value: '22' },
  { label: '少女乐队 (Girls’ Band)', value: '190' },
  { label: '热血 (Hot-Blooded)', value: '1' },
  { label: '末世 (Post-Apocalyptic)', value: '19' },
  { label: '冒险 (Adventure)', value: '50' },
  { label: '慢热 (Slow Burn)', value: '46' },
  { label: '妖怪 (Yokai)', value: '68' },
  { label: '都市 (Urban)', value: '88' },
  { label: '生活 (Daily Life)', value: '12' },
  { label: '救亡 (Salvation)', value: '11' },
  { label: '废萌 (Cute and Clueless)', value: '8' },
  { label: '扮猪吃虎 (Hidden Strength)', value: '17' },
  { label: '玄幻 (Fantasy)', value: '89' },
  { label: '吸血鬼 (Vampires)', value: '70' },
  { label: '腹黑 (Scheming)', value: '39' },
  { label: '丧尸 (Zombies)', value: '26' },
  { label: '原创 (Original)', value: '175' },
  { label: '赛博朋克 (Cyberpunk)', value: '160' },
  { label: '推理 (Mystery)', value: '31' },
  { label: '魔性 (Uncanny)', value: '57' },
  { label: '幽灵 (Ghosts)', value: '69' },
  { label: '神话 (Mythology)', value: '153' },
  { label: '生化 (Biopunk)', value: '36' },
  { label: '奇幻 (Fantasy)', value: '173' },
  { label: '聊天群 (Group Chat)', value: '203' },
  { label: '东京 (Tokyo)', value: '171' },
  { label: '星际高达 (Gundam in Space)', value: '152' },
  { label: '中式克苏鲁 (Chinese Cthulhu)', value: '151' },
  { label: '社团 (Clubs)', value: '63' },
  { label: '国风 (Chinese Style)', value: '172' },
  { label: '废柴流 (Loser Protagonist)', value: '20' },
  { label: '宅斗 (Domestic Power Struggle)', value: '13' },
  { label: '国漫 (Chinese Animation)', value: '182' },
  { label: '美漫 (American Comics)', value: '223' },
];

const TAG_LABELS = new Map(
  [...IP_TAGS, ...ATTRIBUTE_TAGS].map(({ value, label }) => [
    value,
    label.split(' (')[0],
  ]),
);

const SORT_OPTIONS = [
  { label: '默认排序 (Default)', value: '' },
  { label: '更新时间排序 (Recently Updated)', value: 'uptime' },
  { label: '周点击排序 (Weekly Views)', value: 'week_no_vip_click' },
  { label: '月点击排序 (Monthly Views)', value: 'month_no_vip_click' },
  { label: '总点击排序 (Total Views)', value: 'total_click' },
  { label: '周推荐排序 (Weekly Recommendations)', value: 'week_recommend' },
  { label: '月推荐排序 (Monthly Recommendations)', value: 'month_recommend' },
  { label: '总推荐排序 (Recommendations)', value: 'total_recommend' },
  { label: '总收藏排序 (Favorites)', value: 'total_favor' },
];

const DEFAULT_REQUEST_DELAY_MS = 1000;
const MAX_REQUEST_DELAY_MS = 10_000;

let ciweimaoRequestQueue: Promise<void> = Promise.resolve();
let ciweimaoLastRequestAt = 0;

async function waitForRequestSlot(
  delayMs: number,
  signal: Context['signal'],
): Promise<void> {
  let release!: () => void;
  const turn = new Promise<void>(resolve => {
    release = resolve;
  });
  const previous = ciweimaoRequestQueue;
  ciweimaoRequestQueue = previous.then(() => turn);
  await previous;
  try {
    const wait = Math.max(0, ciweimaoLastRequestAt + delayMs - Date.now());
    if (wait > 0) await delay(wait, signal);
    ciweimaoLastRequestAt = Date.now();
  } finally {
    release();
  }
}

class Ciweimao {
  constructor(private readonly ctx: Context) {}

  private getRequestDelayMs(): number {
    const stored = this.ctx.settings.ciweimaoRequestDelayMs;
    const value =
      typeof stored === 'number'
        ? stored
        : typeof stored === 'string' && stored.trim()
          ? Number(stored)
          : NaN;
    if (!Number.isFinite(value)) return DEFAULT_REQUEST_DELAY_MS;
    return Math.min(MAX_REQUEST_DELAY_MS, Math.max(0, Math.floor(value)));
  }

  private async fetchDocument(url: string) {
    await waitForRequestSlot(this.getRequestDelayMs(), this.ctx.signal);
    const response = await this.ctx.fetch(url, { signal: this.ctx.signal });
    if (!response.ok) {
      throw new Error(`Ciweimao request failed: HTTP ${response.status}`);
    }

    const html = await response.text();
    if (
      html.includes('J_ManMachineVerify') ||
      html.includes('man_machine_verify')
    ) {
      throw new Error(
        'Ciweimao requires a CAPTCHA for this page. Complete the verification in a browser and try again.',
      );
    }

    return loadCheerio(html);
  }

  private parseNovels($: ReturnType<typeof loadCheerio>): Work[] {
    const novels: Work[] = [];
    const seen = new Set<string>();

    $(
      '.book-list-table tr, li[data-book-id], .book-item, .booklist > li, .recommend-list > li, .book-list > li',
    ).each((_, element) => {
      const $item = $(element);
      const $link = $item.find('a[href*="/book/"]').first();
      const href = $link.attr('href');
      if (!href) return;

      const path = new URL(href, this.ctx.baseUrl).pathname;
      if (!/^\/book\/\d+\/?$/.test(path) || seen.has(path)) return;

      const $image = $item.find('img').first();
      const name =
        $item.find('.name a').first().text().trim() ||
        $item.find('.info h3').contents().first().text().trim() ||
        $item.find('h3').first().text().trim() ||
        $image.attr('alt')?.trim() ||
        $link.attr('title')?.trim() ||
        $link.text().trim();
      if (!name) return;

      const rawCover =
        $image.attr('data-original') ||
        $image.attr('data-src') ||
        $image.attr('src');
      const cover =
        rawCover && !rawCover.includes('/resources/images/cover.jpg')
          ? new URL(rawCover, this.ctx.baseUrl).href
          : undefined;

      seen.add(path);
      novels.push({ title: name, path, cover });
    });

    return novels;
  }

  async fetchListingPage(
    pageNo: number,
    filters: Values,
    query: string,
    latest: boolean,
  ): Promise<Work[]> {
    const searchTerm = query || String(filters.keyword || '').trim();
    const tagIds = new Set([
      ...((filters.ipTags as readonly string[] | undefined) || []),
      ...((filters.attributeTags as readonly string[] | undefined) || []),
    ]);
    const [categoryType = '0', categoryId = '0'] = (
      (filters.category as string) || '0-0'
    ).split('-');

    const facets: string[] = [];
    for (const tagId of tagIds) {
      const label = TAG_LABELS.get(tagId);
      if (!label) {
        throw new Error(`Unknown Ciweimao tag ID: ${tagId}`);
      }
      facets.push(label);
    }

    const filterPath = [
      categoryType,
      categoryId,
      (filters.sort as string) || (latest ? 'uptime' : '0'),
      (filters.updateTime as string) || '0',
      (filters.wordCount as string) || '0',
      (filters.status as string) || '0',
    ].join('-');
    const facetPath = encodeURIComponent(facets.join('-') || '全部');
    const route = `/get-search-book-list/${filterPath}/${facetPath}/${encodeURIComponent(searchTerm)}/${pageNo}`;
    const $ = await this.fetchDocument(new URL(route, this.ctx.baseUrl).href);
    return this.parseNovels($);
  }

  async details(novelPath: string): Promise<Details> {
    const path = new URL(novelPath, this.ctx.baseUrl).pathname;
    const bookId = path.match(/^\/book\/(\d+)\/?$/)?.[1];
    if (!bookId) {
      throw new Error(`Invalid Ciweimao book path: ${novelPath}`);
    }

    const $ = await this.fetchDocument(`${this.ctx.baseUrl}/book/${bookId}`);
    const $title = $('.book-info h1.book, .book-info h1.title').first();
    const name =
      $title.contents().first().text().trim() ||
      $('meta[name="name"]').attr('content')?.trim() ||
      $('title').text().split('最新章节')[0].trim();
    if (!name) {
      throw new Error('Ciweimao book title was not found.');
    }

    const info = $('.book-info .info');
    const authorLine =
      info.find('.author').text().trim() || $title.find('span').text().trim();
    const author =
      $title.find('span a').first().text().trim() ||
      authorLine.split(/\s+著/)[0]?.trim() ||
      undefined;
    const summary =
      $('.book-desc .desc-cnt, .book-intro-cnt .book-desc').text().trim() ||
      undefined;
    const coverUrl =
      $('.book-info .cover img').attr('data-original') ||
      $('.book-info .cover img').attr('data-src') ||
      $('img')
        .filter((_, element) => $(element).attr('alt')?.trim() === name)
        .first()
        .attr('data-original') ||
      $('meta[property="og:image"]').attr('content');
    const cover =
      coverUrl && !coverUrl.includes('/resources/images/cover.jpg')
        ? new URL(coverUrl, this.ctx.baseUrl).href
        : undefined;
    const intro = info.find('.intro').text() || $('.book-info').text();
    const status = intro.includes('已完结')
      ? WorkStatus.Completed
      : WorkStatus.Ongoing;

    const $chapters =
      $('#J_ReadAll').length > 0
        ? await this.fetchDocument(
            `${this.ctx.baseUrl}/chapter/get_chapter_list_in_chapter_detail?book_id=${bookId}&chapter_id=0&orderby=0`,
          )
        : $;

    const chapters: Chapter[] = [];
    const chapterPaths = new Set<string>();
    $chapters(
      '.catalogue-list a[href*="/chapter/"], .book-chapter-box a[href*="/chapter/"]',
    ).each((index, element) => {
      const $link = $chapters(element);
      const href = $link.attr('href');
      const chapterId = href?.match(/\/chapter\/(\d+)/)?.[1];
      const rawName = $link.text().trim();
      if (!chapterId || !rawName) return;

      const chapterPath = `/chapter/${chapterId}`;
      if (chapterPaths.has(chapterPath)) return;
      chapterPaths.add(chapterPath);

      const isLocked = $link.find('.icon-lock').length > 0;
      const chapterName = isLocked ? `🔒 ${rawName}` : rawName;
      const number = rawName.match(/第\s*(\d+)\s*章/);
      chapters.push({
        title: chapterName,
        path: chapterPath,
        number: number ? Number(number[1]) : index + 1,
      });
    });

    return {
      layout: ChapterLayout.Flat,
      title: name,
      path: `/book/${bookId}`,
      cover,
      authors: author ? [author] : [],
      summary,
      status,
      genres: authorLine
        .split('/')
        .slice(1, 2)
        .map(part => part.trim())
        .filter(Boolean),
      chapters,
    };
  }

  async chapter(chapterPath: string): Promise<ChapterResult> {
    const chapterId = chapterPath.match(/\/chapter\/(\d+)/)?.[1];
    if (!chapterId) {
      throw new Error(`Invalid Ciweimao chapter path: ${chapterPath}`);
    }

    let lastError: unknown;
    for (const host of ['mip', 'wap']) {
      try {
        const $ = await this.fetchDocument(
          `https://${host}.ciweimao.com/chapter/${chapterId}`,
        );
        const content = this.parseChapterContent($);
        if (content) return content;
      } catch (error) {
        lastError = error;
      }
    }

    if (lastError) throw lastError;
    throw new Error(
      'Ciweimao chapter content was not found. It may be unavailable or require access on the site.',
    );
  }

  private parseChapterContent(
    $: ReturnType<typeof loadCheerio>,
  ): ChapterResult | undefined {
    const $content = $('#J_BookRead');
    if (!$content.length) return undefined;

    $content.find('script, style, .num-link').remove();
    $content.find('span').each((_, element) => {
      const $element = $(element);
      if ($element.find('img').length > 0) {
        $element.replaceWith($element.contents());
      } else {
        $element.remove();
      }
    });

    $content.find('img').each((_, element) => {
      const $image = $(element);
      const imageSource = [
        $image.attr('data-original'),
        $image.attr('data-src'),
        $image.attr('data-lazy-src'),
        $image.attr('data-echo'),
        $image.attr('src'),
        $image.attr('data-srcset')?.split(',')[0]?.trim().split(/\s+/)[0],
      ].find(
        source =>
          source &&
          !/^data:image\/(?:gif|png);base64,/i.test(source) &&
          source !== 'about:blank',
      );

      if (imageSource) {
        try {
          const url = new URL(imageSource, this.ctx.baseUrl);
          if (!/^https?:$/.test(url.protocol)) {
            $image.remove();
            return;
          }
          $image.attr('src', url.href);
        } catch {
          throw new Error(`Invalid Ciweimao chapter image URL: ${imageSource}`);
        }
      } else {
        $image.remove();
        return;
      }
      $image.attr('loading', 'lazy');
    });

    $content.find('p.chapter').each((_, element) => {
      const $paragraph = $(element);
      const firstNode = $paragraph.contents()[0];
      if (firstNode?.type === 'text') {
        firstNode.data = firstNode.data.replace(/^[\s\u3000]+/, '');
      }
    });

    const hasImages = $content.find('img[src]').length > 0;
    const hasText = Boolean($content.text().trim());
    if (!hasText && !hasImages) return undefined;

    return {
      state: ChapterState.Ready,
      contentType: ContentType.Novel,
      html: $content.html() || '',
    };
  }

  resolveUrl(path: string): string {
    return new URL(path, this.ctx.baseUrl).href;
  }
}

async function listing(
  ctx: Context,
  page: number,
  filters: Values,
  query = '',
  latest = false,
) {
  const items = await new Ciweimao(ctx).fetchListingPage(
    page,
    filters,
    query.trim(),
    latest,
  );
  return { items, hasNextPage: items.length > 0 };
}
export default definePlugin(
  {
    apiVersion: 3,
    id: 'ciweimao.com',
    name: 'Ciweimao',
    version: '1.1.2',
    baseUrl: 'https://www.ciweimao.com',
    assets: { icon: 'icon.svg' },
    imageRequestInit: {
      headers: { Referer: 'https://www.ciweimao.com/' },
    },
    renderHomepage: () => [
      { type: HomepageType.Popular },
      { type: HomepageType.Latest },
    ],
    getFilters() {
      return [
        {
          key: 'category',
          label: 'Category',
          type: InputType.Picker,
          defaultValue: '0-0',
          options: CATEGORIES,
        },
        {
          key: 'ipTags',
          label: 'IP Tags',
          type: InputType.Checkbox,
          defaultValue: [],
          options: IP_TAGS,
        },
        {
          key: 'attributeTags',
          label: 'Attributes',
          type: InputType.Checkbox,
          defaultValue: [],
          options: ATTRIBUTE_TAGS,
        },
        {
          key: 'sort',
          label: 'Sort By',
          type: InputType.Picker,
          defaultValue: '',
          options: SORT_OPTIONS,
        },
        {
          key: 'keyword',
          label: 'Search by Title',
          type: InputType.Text,
          defaultValue: '',
        },
        {
          key: 'wordCount',
          label: 'Word Count',
          type: InputType.Picker,
          defaultValue: '0',
          options: [
            { label: '不限 (Any)', value: '0' },
            { label: '15万以下 (Under 150K)', value: '1' },
            { label: '15万-30万 (150K-300K)', value: '2' },
            { label: '30万-50万 (300K-500K)', value: '3' },
            { label: '50万-100万 (500K-1M)', value: '4' },
            { label: '100万-200万 (1M-2M)', value: '5' },
            { label: '200万以上 (Over 2M)', value: '6' },
          ],
        },
        {
          key: 'status',
          label: 'Status / Access',
          type: InputType.Picker,
          defaultValue: '0',
          options: [
            { label: '不限 (Any)', value: '0' },
            { label: '完本 (Completed)', value: '1' },
            { label: '免费作品 (Free Only)', value: '2' },
          ],
        },
        {
          key: 'updateTime',
          label: 'Updated',
          type: InputType.Picker,
          defaultValue: '0',
          options: [
            { label: '不限 (Any)', value: '0' },
            { label: '三日内 (Within 3 Days)', value: '1' },
            { label: '七日内 (Within 7 Days)', value: '2' },
            { label: '本月内 (Within This Month)', value: '3' },
            { label: '一月内 (Within 1 Month)', value: '4' },
          ],
        },
      ];
    },
    getSettings: () => [
      {
        key: 'ciweimaoRequestDelayMs',
        label:
          'Thời gian chờ giữa các yêu cầu (ms, 0–10000; mặc định 1000; 0 = tắt)',
        type: InputType.Text,
        defaultValue: String(DEFAULT_REQUEST_DELAY_MS),
      },
    ],
    search: ({ ctx, page, filters, query }) =>
      listing(ctx, page, filters, query),
    details: ({ ctx, path }) => new Ciweimao(ctx).details(path),

    chapter: ({ ctx, path }) => new Ciweimao(ctx).chapter(path),
    resolveUrl: ({ ctx, path }) => new Ciweimao(ctx).resolveUrl(path),
  },
  events => {
    events.handle(
      NekoriEvents.HomepageAction,
      ({ ctx, page, filters, action }) =>
        listing(ctx, page, filters, '', action.type === HomepageType.Latest),
    );
  },
);
