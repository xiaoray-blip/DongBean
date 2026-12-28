/**
 * Embedded browse pool for the English (international) build add-on.
 * Curated premium sites outside China; theme IDs match the shared catalog.
 */
import type { BrowseThemeId } from "./homeBrowseThemes";

export type BrowseSiteSeed = {
  id: string;
  title: string;
  href: string;
  blurb?: string;
  linkLabel?: string;
  theme?: BrowseThemeId;
  qualityScore?: number;
  performance?: {
    avgLoadMs?: number;
    lastLoadMs?: number;
    okRate?: number;
    sampleCount?: number;
    failCount?: number;
    score?: number;
  };
};

export const EMBEDDED_BROWSE_SITES: BrowseSiteSeed[] = [
  // video
  { id: "vimeo", title: "Vimeo", href: "https://vimeo.com/", linkLabel: "Browse", theme: "video", blurb: "Independent film and creative video." },
  { id: "ted", title: "TED Talks", href: "https://www.ted.com/", linkLabel: "Browse", theme: "video", blurb: "Ideas worth spreading." },

  // anime
  { id: "pixiv", title: "Pixiv", href: "https://www.pixiv.net/", linkLabel: "Browse", theme: "anime", blurb: "Illustration and fan art community." },
  { id: "bangumi", title: "Bangumi", href: "https://bgm.tv/", linkLabel: "Browse", theme: "anime", blurb: "Anime & manga database." },

  // music
  { id: "bandcamp", title: "Bandcamp", href: "https://bandcamp.com/", linkLabel: "Browse", theme: "music", blurb: "Independent music and artists." },
  { id: "imslp", title: "IMSLP", href: "https://imslp.org/", linkLabel: "Browse", theme: "music", blurb: "Public-domain sheet music library." },

  // ai
  { id: "hf", title: "Hugging Face", href: "https://huggingface.co/", linkLabel: "Browse", theme: "ai", blurb: "Open models and ML community." },

  // game
  { id: "itch", title: "itch.io", href: "https://itch.io/", linkLabel: "Browse", theme: "game", blurb: "Indie games and jam entries." },
  { id: "opengameart", title: "OpenGameArt", href: "https://opengameart.org/", linkLabel: "Browse", theme: "game", blurb: "Free game assets." },

  // encyclopedia
  { id: "wikipedia", title: "Wikipedia", href: "https://en.wikipedia.org/wiki/Main_Page", linkLabel: "Browse", theme: "encyclopedia", blurb: "Free encyclopedia." },
  { id: "wiktionary", title: "Wiktionary", href: "https://en.wiktionary.org/", linkLabel: "Browse", theme: "encyclopedia", blurb: "Multilingual dictionary." },

  // dev
  { id: "devdocs", title: "DevDocs", href: "https://devdocs.io/", linkLabel: "Browse", theme: "dev", blurb: "Combined API documentation." },
  { id: "rust-lang", title: "Rust", href: "https://www.rust-lang.org/", linkLabel: "Browse", theme: "dev", blurb: "Rust programming language." },
  { id: "go-dev", title: "Go", href: "https://go.dev/", linkLabel: "Browse", theme: "dev", blurb: "Go language docs and blog." },
  { id: "python-org", title: "Python", href: "https://www.python.org/", linkLabel: "Browse", theme: "dev", blurb: "Python official site." },
  { id: "kernel-org", title: "kernel.org", href: "https://www.kernel.org/", linkLabel: "Browse", theme: "dev", blurb: "Linux kernel releases." },
  { id: "docker", title: "Docker", href: "https://www.docker.com/", linkLabel: "Browse", theme: "dev", blurb: "Containers and Docker Hub." },
  { id: "kubernetes", title: "Kubernetes", href: "https://kubernetes.io/", linkLabel: "Browse", theme: "dev", blurb: "Container orchestration." },

  // tool
  { id: "regex101", title: "regex101", href: "https://regex101.com/", linkLabel: "Browse", theme: "tool", blurb: "Regex debugger and tester." },
  { id: "excalidraw", title: "Excalidraw", href: "https://excalidraw.com/", linkLabel: "Browse", theme: "tool", blurb: "Hand-drawn style whiteboard." },
  { id: "photopea", title: "Photopea", href: "https://www.photopea.com/", linkLabel: "Browse", theme: "tool", blurb: "Online image editor." },
  { id: "caniuse", title: "Can I use", href: "https://caniuse.com/", linkLabel: "Browse", theme: "tool", blurb: "Browser support tables." },
  { id: "tinypng", title: "TinyPNG", href: "https://tinypng.com/", linkLabel: "Browse", theme: "tool", blurb: "Smart image compression." },

  // learn
  { id: "ocw-mit", title: "MIT OpenCourseWare", href: "https://ocw.mit.edu/", linkLabel: "Browse", theme: "learn", blurb: "Free MIT course materials." },

  // science
  { id: "arxiv", title: "arXiv", href: "https://arxiv.org/", linkLabel: "Browse", theme: "science", blurb: "Open research preprints." },
  { id: "nasa", title: "NASA", href: "https://www.nasa.gov/", linkLabel: "Browse", theme: "science", blurb: "Space exploration and science." },
  { id: "nature", title: "Nature", href: "https://www.nature.com/", linkLabel: "Browse", theme: "science", blurb: "Science journal and news." },
  { id: "ourworldindata", title: "Our World in Data", href: "https://ourworldindata.org/", linkLabel: "Browse", theme: "science", blurb: "Research-driven global trends." },

  // news
  { id: "solidot", title: "Solidot", href: "https://www.solidot.org/", linkLabel: "Browse", theme: "news", blurb: "Tech news digest." },

  // travel / map
  { id: "openstreetmap", title: "OpenStreetMap", href: "https://www.openstreetmap.org/", linkLabel: "Browse", theme: "map", blurb: "Open map data." },
  { id: "wikivoyage", title: "Wikivoyage", href: "https://en.wikivoyage.org/", linkLabel: "Browse", theme: "travel", blurb: "Free travel guide." },

  // weather
  { id: "nullschool", title: "Earth Nullschool", href: "https://earth.nullschool.net/", linkLabel: "Browse", theme: "weather", blurb: "Global wind and weather visualization." },

  // finance
  { id: "worldbank", title: "World Bank Data", href: "https://data.worldbank.org/", linkLabel: "Browse", theme: "finance", blurb: "Global development indicators." },
  { id: "oecd", title: "OECD", href: "https://www.oecd.org/", linkLabel: "Browse", theme: "finance", blurb: "Economic policy and data." },

  // read
  { id: "loc", title: "Library of Congress", href: "https://www.loc.gov/", linkLabel: "Browse", theme: "read", blurb: "US library collections." },
  { id: "gutenberg", title: "Project Gutenberg", href: "https://www.gutenberg.org/", linkLabel: "Browse", theme: "literature", blurb: "Free ebooks." },

  // health
  { id: "who", title: "WHO", href: "https://www.who.int/", linkLabel: "Browse", theme: "health", blurb: "World Health Organization." },
  { id: "cdc", title: "CDC", href: "https://www.cdc.gov/", linkLabel: "Browse", theme: "health", blurb: "US public health guidance." },

  // design
  { id: "diagrams", title: "diagrams.net", href: "https://app.diagrams.net/", linkLabel: "Browse", theme: "design", blurb: "Diagrams and flowcharts." },

  // sports
  { id: "olympics", title: "Olympics", href: "https://olympics.com/", linkLabel: "Browse", theme: "sports", blurb: "Olympic news and archives." },

  // pet
  { id: "aspca", title: "ASPCA", href: "https://www.aspca.org/", linkLabel: "Browse", theme: "pet", blurb: "Animal welfare resources." },

  // open standards / misc tool
  { id: "w3c", title: "W3C", href: "https://www.w3.org/", linkLabel: "Browse", theme: "dev", blurb: "Web standards." },
  { id: "ietf", title: "IETF", href: "https://www.ietf.org/", linkLabel: "Browse", theme: "dev", blurb: "Internet protocol standards." },
  { id: "postgresql", title: "PostgreSQL", href: "https://www.postgresql.org/", linkLabel: "Browse", theme: "dev", blurb: "Open-source database." },
  { id: "sqlite", title: "SQLite", href: "https://www.sqlite.org/", linkLabel: "Browse", theme: "dev", blurb: "Embedded SQL engine." },
  { id: "redis", title: "Redis", href: "https://redis.io/", linkLabel: "Browse", theme: "dev", blurb: "In-memory data store." },
  { id: "grafana", title: "Grafana", href: "https://grafana.com/", linkLabel: "Browse", theme: "dev", blurb: "Observability dashboards." },
  { id: "debian", title: "Debian", href: "https://www.debian.org/", linkLabel: "Browse", theme: "dev", blurb: "Debian GNU/Linux." },
  { id: "ubuntu", title: "Ubuntu", href: "https://ubuntu.com/", linkLabel: "Browse", theme: "dev", blurb: "Ubuntu Linux." },
  { id: "fsf", title: "FSF", href: "https://www.fsf.org/", linkLabel: "Browse", theme: "dev", blurb: "Free Software Foundation." },
  { id: "home-assistant", title: "Home Assistant", href: "https://www.home-assistant.io/", linkLabel: "Browse", theme: "home", blurb: "Open home automation." },
  { id: "raspberrypi", title: "Raspberry Pi", href: "https://www.raspberrypi.com/", linkLabel: "Browse", theme: "dev", blurb: "Pi boards and docs." },
  { id: "metmuseum", title: "The Met", href: "https://www.metmuseum.org/", linkLabel: "Browse", theme: "read", blurb: "Art museum collections." },
  { id: "europeana", title: "Europeana", href: "https://www.europeana.eu/", linkLabel: "Browse", theme: "read", blurb: "European cultural heritage." },
  { id: "un", title: "United Nations", href: "https://www.un.org/", linkLabel: "Browse", theme: "news", blurb: "UN news and documents." },
  { id: "esa", title: "ESA", href: "https://www.esa.int/", linkLabel: "Browse", theme: "science", blurb: "European Space Agency." },
  { id: "noaa", title: "NOAA", href: "https://www.noaa.gov/", linkLabel: "Browse", theme: "science", blurb: "US weather and oceans." },
  { id: "doi", title: "DOI", href: "https://www.doi.org/", linkLabel: "Browse", theme: "science", blurb: "Digital object identifiers." },
  { id: "plos", title: "PLOS", href: "https://plos.org/", linkLabel: "Browse", theme: "science", blurb: "Open-access research." },
  { id: "apache", title: "Apache Software Foundation", href: "https://www.apache.org/", linkLabel: "Browse", theme: "dev", blurb: "Apache open-source projects." },
  { id: "nginx", title: "nginx", href: "https://nginx.org/", linkLabel: "Browse", theme: "dev", blurb: "Web server and proxy." },
  { id: "terraform", title: "Terraform", href: "https://www.terraform.io/", linkLabel: "Browse", theme: "dev", blurb: "Infrastructure as code." },
  { id: "ansible", title: "Ansible", href: "https://www.ansible.com/", linkLabel: "Browse", theme: "dev", blurb: "IT automation." },
  { id: "ilovepdf", title: "iLovePDF", href: "https://www.ilovepdf.com/", linkLabel: "Browse", theme: "tool", blurb: "PDF tools online." },
  { id: "smallpdf", title: "Smallpdf", href: "https://smallpdf.com/", linkLabel: "Browse", theme: "tool", blurb: "PDF convert and edit." },
  { id: "vscode-dev", title: "VS Code for the Web", href: "https://vscode.dev/", linkLabel: "Browse", theme: "dev", blurb: "Browser-based VS Code." },
  { id: "w3schools", title: "W3Schools", href: "https://www.w3schools.com/", linkLabel: "Browse", theme: "learn", blurb: "Web dev tutorials." },
  { id: "developer-chrome", title: "Chrome Developers", href: "https://developer.chrome.com/", linkLabel: "Browse", theme: "dev", blurb: "Chrome and web platform docs." }
];
