import { createBrowseThemeRules, type BrowseThemeId, type Rule } from "./browseThemeRules";
export {
  type BrowseThemeId,
  type BrowseThemeSource,
  BROWSE_THEME_ORDER,
  shuffleBrowseThemes,
  orderBrowseThemesByAffinity,
  seedMatchesTheme
} from "./browseThemeRules";

export const BROWSE_THEME_LABELS: Record<BrowseThemeId, string> = {
  video: "Video",
  anime: "Anime",
  music: "Music",
  ai: "AI",
  game: "Games",
  dance: "Dance",
  funny: "Funny",
  livestream: "Live",
  wallpaper: "Wallpapers",
  shop: "Shopping",
  social: "Social",
  news: "News",
  literature: "Literature",
  encyclopedia: "Encyclopedia",
  read: "Reading",
  travel: "Travel",
  food: "Food",
  life: "Life services",
  weather: "Weather",
  map: "Maps",
  sports: "Sports",
  fitness: "Fitness",
  health: "Health",
  parent: "Parenting",
  fashion: "Fashion",
  beauty: "Beauty",
  learn: "Learning",
  dev: "Development",
  tool: "Online tools",
  design: "Design",
  photography: "Photography",
  science: "Science",
  auto: "Automotive",
  finance: "Finance",
  home: "Home",
  job: "Jobs",
  gossip: "Entertainment",
  pet: "Pets",
  other: "General"
};

const HOST_RULES: Rule[] = [
  { theme: "video", re: /vimeo|ted\.com|dailymotion/i },
  { theme: "anime", re: /pixiv|bangumi|bgm\.tv|myanimelist/i },
  { theme: "music", re: /bandcamp|spotify|soundcloud|imslp/i },
  { theme: "ai", re: /huggingface|openai|anthropic|perplexity/i },
  { theme: "game", re: /itch\.io|steam|epicgames|opengameart/i },
  { theme: "encyclopedia", re: /wikipedia|wiktionary|wikimedia/i },
  { theme: "dev", re: /github|gitlab|devdocs|rust-lang|golang|python\.org|nodejs|docker|kubernetes|kernel\.org|postgresql|nginx|terraform/i },
  { theme: "tool", re: /regex101|excalidraw|photopea|caniuse|tinypng|ilovepdf|smallpdf/i },
  { theme: "learn", re: /ocw\.mit|khanacademy|coursera|edx\.org|w3schools/i },
  { theme: "science", re: /arxiv|nasa|nature\.com|science\.org|plos|ourworldindata/i },
  { theme: "news", re: /reuters|bbc|apnews|theguardian|solidot/i },
  { theme: "map", re: /openstreetmap/i },
  { theme: "travel", re: /wikivoyage|tripadvisor|booking\.com/i },
  { theme: "weather", re: /nullschool|weather\.gov|wunderground/i },
  { theme: "finance", re: /worldbank|oecd|imf\.org|bloomberg/i },
  { theme: "health", re: /who\.int|cdc\.gov|nih\.gov|mayoclinic/i },
  { theme: "read", re: /gutenberg|loc\.gov|europeana|metmuseum/i },
  { theme: "design", re: /behance|dribbble|figma|diagrams\.net/i },
  { theme: "pet", re: /aspca|petfinder/i }
];

const TEXT_RULES: Rule[] = [
  { theme: "video", re: /video|film|movie|streaming|documentary/i },
  { theme: "anime", re: /anime|manga|otaku|cosplay|pixiv/i },
  { theme: "music", re: /music|podcast|album|radio|band/i },
  { theme: "ai", re: /AI|LLM|GPT|machine learning|chatbot/i },
  { theme: "game", re: /game|gaming|playstation|xbox|nintendo/i },
  { theme: "dev", re: /developer|programming|code|API|framework|open.?source/i },
  { theme: "learn", re: /course|learn|education|tutorial|MOOC/i },
  { theme: "science", re: /science|research|paper|arxiv|space/i },
  { theme: "news", re: /news|headline|breaking|journalism/i },
  { theme: "encyclopedia", re: /encyclopedia|dictionary|wiki/i },
  { theme: "tool", re: /tool|utility|converter|editor|online/i },
  { theme: "finance", re: /finance|stock|market|invest|economy/i },
  { theme: "health", re: /health|medical|hospital|wellness/i },
  { theme: "travel", re: /travel|trip|hotel|flight|tourism/i },
  { theme: "food", re: /food|recipe|cooking|restaurant/i },
  { theme: "sports", re: /sport|football|basketball|olympic/i },
  { theme: "pet", re: /pet|dog|cat|animal/i }
];

export const { inferBrowseTheme, browseThemeLabel } =
  createBrowseThemeRules(BROWSE_THEME_LABELS, HOST_RULES, TEXT_RULES);
