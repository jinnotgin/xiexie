// Days in Singapore with words of their own in the daily five: five from easy to hard, then the secret one.
import type { DailyWord } from "../src/lib/daily";

/** Dates that move with the moon and sun: Chinese New Year, Qingming, Dragon Boat, Mid-Autumn, Winter Solstice.
 *  From the Hong Kong Observatory's conversion tables. Don't work them out with Intl's Chinese calendar: it puts
 *  Chinese New Year a day out in 2027 and 2030. */
const MOVING: Record<number, string[]> = {
  2027: ["02-06", "04-05", "06-09", "09-15", "12-22"],
  2028: ["01-26", "04-04", "05-28", "10-03", "12-21"],
  2029: ["02-13", "04-04", "06-16", "09-22", "12-21"],
  2030: ["02-03", "04-05", "06-05", "09-12", "12-22"],
  2031: ["01-23", "04-05", "06-24", "10-01", "12-22"],
  2032: ["02-11", "04-04", "06-12", "09-19", "12-21"],
  2033: ["01-31", "04-04", "06-01", "09-08", "12-21"],
  2034: ["02-19", "04-05", "06-20", "09-27", "12-22"],
  2035: ["02-08", "04-05", "06-10", "09-16", "12-22"],
};

/** Holidays whose dates are only settled the year before: Hari Raya Puasa, Hari Raya Haji, Vesak Day, Deepavali.
 *  Add a year here once the Ministry of Manpower announces it (mom.gov.sg, around June). Until then they're ordinary days. */
const ANNOUNCED: Record<number, string[]> = {
  2027: ["03-10", "05-17", "05-20", "10-28"],
};

const SETS: Record<string, [string, string, string][]> = {
  newYear: [["新年", "xīn nián", "new year"], ["开始", "kāi shǐ", "to begin; start"], ["希望", "xī wàng", "to hope; hope"], ["日历", "rì lì", "calendar"], ["愿望", "yuàn wàng", "wish"], ["烟花", "yān huā", "fireworks"]],
  cnyEve: [["家人", "jiā rén", "family members"], ["晚饭", "wǎn fàn", "dinner"], ["打扫", "dǎ sǎo", "to clean; to sweep"], ["火锅", "huǒ guō", "hotpot"], ["团圆", "tuán yuán", "to reunite as a family"], ["除夕", "chú xī", "Lunar New Year's Eve"]],
  cny: [["红包", "hóng bāo", "red packet"], ["春节", "chūn jié", "Spring Festival; Chinese New Year"], ["拜年", "bài nián", "to visit and wish a happy new year"], ["发财", "fā cái", "to get rich"], ["恭喜", "gōng xǐ", "congratulations"], ["鞭炮", "biān pào", "firecrackers"]],
  cnyTwo: [["平安", "píng ān", "safe and well"], ["鱼生", "yú shēng", "raw fish salad tossed at New Year"], ["热闹", "rè nao", "lively; bustling"], ["健康", "jiàn kāng", "health; healthy"], ["长辈", "zhǎng bèi", "one's elders"], ["舞狮", "wǔ shī", "lion dance"]],
  lantern: [["明亮", "míng liàng", "bright"], ["花灯", "huā dēng", "festive lantern"], ["汤圆", "tāng yuán", "glutinous rice balls in soup"], ["元宵", "yuán xiāo", "Lantern Festival"], ["圆满", "yuán mǎn", "satisfactory; complete"], ["灯谜", "dēng mí", "riddles written on lanterns"]],
  qingming: [["雨水", "yǔ shuǐ", "rainwater"], ["清明", "qīng míng", "Qingming, the tomb-sweeping festival"], ["鲜花", "xiān huā", "fresh flowers"], ["祖先", "zǔ xiān", "ancestors"], ["怀念", "huái niàn", "to remember fondly"], ["扫墓", "sǎo mù", "to sweep a grave"]],
  labour: [["工人", "gōng rén", "worker"], ["休息", "xiū xi", "to rest"], ["努力", "nǔ lì", "to work hard"], ["假期", "jià qī", "holiday"], ["劳动", "láo dòng", "labour; physical work"], ["贡献", "gòng xiàn", "to contribute; contribution"]],
  mothers: [["妈妈", "mā ma", "mum"], ["母亲", "mǔ qīn", "mother"], ["照顾", "zhào gù", "to take care of"], ["感谢", "gǎn xiè", "to thank"], ["拥抱", "yōng bào", "to hug"], ["慈祥", "cí xiáng", "kindly, of an older person"]],
  dragonBoat: [["河水", "hé shuǐ", "river water"], ["比赛", "bǐ sài", "competition; match"], ["龙舟", "lóng zhōu", "dragon boat"], ["端午", "duān wǔ", "Dragon Boat Festival"], ["传统", "chuán tǒng", "tradition"], ["锣鼓", "luó gǔ", "gongs and drums"]],
  national: [["生日", "shēng rì", "birthday"], ["国家", "guó jiā", "country"], ["国旗", "guó qí", "national flag"], ["国歌", "guó gē", "national anthem"], ["团结", "tuán jié", "to unite; united"], ["繁荣", "fán róng", "prosperous"]],
  teachers: [["老师", "lǎo shī", "teacher"], ["学生", "xué sheng", "student"], ["黑板", "hēi bǎn", "blackboard"], ["耐心", "nài xīn", "patience; patient"], ["教导", "jiào dǎo", "to teach and guide"], ["栽培", "zāi péi", "to nurture; to cultivate"]],
  midAutumn: [["月亮", "yuè liang", "the moon"], ["中秋", "zhōng qiū", "Mid-Autumn Festival"], ["月饼", "yuè bǐng", "mooncake"], ["灯笼", "dēng long", "lantern"], ["玉兔", "yù tù", "the Jade Rabbit in the moon"], ["赏月", "shǎng yuè", "to admire the full moon"]],
  children: [["儿童", "ér tóng", "children"], ["玩具", "wán jù", "toy"], ["气球", "qì qiú", "balloon"], ["游戏", "yóu xì", "game"], ["糖果", "táng guǒ", "sweets"], ["童年", "tóng nián", "childhood"]],
  solstice: [["冬天", "dōng tiān", "winter"], ["冬至", "dōng zhì", "Winter Solstice"], ["季节", "jì jié", "season"], ["温暖", "wēn nuǎn", "warm"], ["寒冷", "hán lěng", "cold; frigid"], ["饺子", "jiǎo zi", "dumpling"]],
  christmasEve: [["雪人", "xuě rén", "snowman"], ["分享", "fēn xiǎng", "to share"], ["交换", "jiāo huàn", "to exchange"], ["派对", "pài duì", "party"], ["装饰", "zhuāng shì", "to decorate; decoration"], ["铃铛", "líng dang", "small bell"]],
  christmas: [["快乐", "kuài lè", "happy"], ["礼物", "lǐ wù", "gift; present"], ["雪花", "xuě huā", "snowflake"], ["圣诞", "shèng dàn", "Christmas"], ["祝福", "zhù fú", "blessing; to wish well"], ["驯鹿", "xùn lù", "reindeer"]],
  hariRayaPuasa: [["新衣", "xīn yī", "new clothes"], ["朋友", "péng you", "friend"], ["原谅", "yuán liàng", "to excuse; to forgive"], ["团聚", "tuán jù", "to get together again"], ["开斋", "kāi zhāi", "to break a fast"], ["佳节", "jiā jié", "festive day"]],
  hariRayaHaji: [["帮助", "bāng zhù", "to help; help"], ["邻居", "lín jū", "neighbour"], ["善良", "shàn liáng", "good and honest; kindhearted"], ["感恩", "gǎn ēn", "to be grateful"], ["祈祷", "qí dǎo", "to pray"], ["朝圣", "cháo shèng", "to go on a pilgrimage"]],
  vesak: [["花朵", "huā duǒ", "flower; blossom"], ["和平", "hé píng", "peace"], ["莲花", "lián huā", "lotus flower"], ["宁静", "níng jìng", "tranquil"], ["智慧", "zhì huì", "wisdom; intelligence"], ["慈悲", "cí bēi", "compassion"]],
  deepavali: [["灯光", "dēng guāng", "light from a lamp"], ["彩色", "cǎi sè", "colourful; multicoloured"], ["油灯", "yóu dēng", "oil lamp"], ["胜利", "shèng lì", "victory"], ["黑暗", "hēi àn", "dark"], ["灿烂", "càn làn", "brilliant; dazzling"]],
  goodFriday: [["春天", "chūn tiān", "spring (season)"], ["唱歌", "chàng gē", "to sing a song"], ["安静", "ān jìng", "quiet; peaceful"], ["教堂", "jiào táng", "church"], ["信心", "xìn xīn", "faith; confidence"], ["牺牲", "xī shēng", "to sacrifice; sacrifice"]],
  fathers: [["爸爸", "bà ba", "dad"], ["父亲", "fù qīn", "father"], ["辛苦", "xīn kǔ", "exhausting; hard"], ["依靠", "yī kào", "to rely on; to depend on"], ["肩膀", "jiān bǎng", "shoulder"], ["榜样", "bǎng yàng", "role model"]],
  harmony: [["不同", "bù tóng", "different; distinct"], ["语言", "yǔ yán", "language"], ["文化", "wén huà", "culture"], ["尊重", "zūn zhòng", "to respect"], ["和谐", "hé xié", "harmonious; harmony"], ["包容", "bāo róng", "to accept others as they are"]],
};

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const shift = (day: string, n: number) => iso(Date.parse(day) + n * 86400000);
/** The nth given weekday (0 = Sunday) of a month. */
const nth = (year: number, month: number, weekday: number, n: number) => {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  return iso(Date.UTC(year, month - 1, 1 + (weekday - first + 7) % 7 + (n - 1) * 7));
};

/** Easter Sunday (the anonymous Gregorian algorithm). */
const easter = (y: number) => {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return iso(Date.UTC(y, Math.floor(n / 31) - 1, n % 31 + 1));
};

/** Every special day in a year, as [day, name of its set]. Festivals that move are known from 2027 to 2035. */
export function specialDays(year: number): [day: string, set: string][] {
  const out: [string, string][] = [
    [`${year}-01-01`, "newYear"], [`${year}-05-01`, "labour"], [nth(year, 5, 0, 2), "mothers"], [`${year}-08-09`, "national"],
    [shift(easter(year), -2), "goodFriday"], [nth(year, 6, 0, 3), "fathers"], [`${year}-07-21`, "harmony"],
    [nth(year, 9, 5, 1), "teachers"], [nth(year, 10, 5, 1), "children"], [`${year}-12-24`, "christmasEve"], [`${year}-12-25`, "christmas"],
  ];
  if (MOVING[year]) {
    const [cny, qingming, dragonBoat, midAutumn, solstice] = MOVING[year].map(d => `${year}-${d}`);
    out.push([shift(cny, -1), "cnyEve"], [cny, "cny"], [shift(cny, 1), "cnyTwo"], [shift(cny, 14), "lantern"],
      [qingming, "qingming"], [dragonBoat, "dragonBoat"], [midAutumn, "midAutumn"], [solstice, "solstice"]);
  }
  ANNOUNCED[year]?.forEach((d, i) => out.push([`${year}-${d}`, ["hariRayaPuasa", "hariRayaHaji", "vesak", "deepavali"][i]]));
  return out;
}

/** A special day's six words, or null on an ordinary day. */
export function specialWords(day: string): DailyWord[] | null {
  const set = specialDays(Number(day.slice(0, 4))).find(([d]) => d === day)?.[1];
  return set ? SETS[set].map(([w, p, e]) => ({ w, p, e })) : null;
}

/** Words kept for special days, so they don't turn up in an ordinary week as well. */
export const RESERVED = new Set(Object.values(SETS).flat().map(([w]) => w));
