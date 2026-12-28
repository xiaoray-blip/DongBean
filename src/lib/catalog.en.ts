/**
 * English add-on catalog: same structure as the Chinese edition, international copy & URLs.
 */
export type { Moment } from "./catalog";

export const TAG_LABELS: Record<string, string> = {
  calm: "Calm",
  energy: "Energy",
  social: "Social",
  create: "Create",
  body: "Body",
  mind: "Mind",
  play: "Play",
  nature: "Nature",
  routine: "Routine"
};

export const CATALOG: import("./catalog").Moment[] = [
  {
    id: "app-feed-1",
    title: "Short-form feed vibe",
    hint: "Longer dwell and Love pushes similar cards locally — only in-app behavior is learned.",
    tags: { energy: 0.85, play: 0.75, social: 0.35, mind: 0.2 },
    appAxes: { feed: 1, music: 0.12 },
    surprise: 0.88
  },
  {
    id: "app-feed-2",
    title: "Long-form video & community",
    hint: "Tutorials, live streams, series — dwell boosts feed + create axes.",
    tags: { create: 0.75, mind: 0.55, play: 0.65, calm: 0.2 },
    appAxes: { feed: 0.75, photo: 0.25, tool: 0.15 },
    surprise: 0.72
  },
  {
    id: "app-music-1",
    title: "Music & podcasts",
    hint: "Work context slightly boosts music/maps axes; privacy mode stays local.",
    tags: { calm: 0.65, routine: 0.45, energy: 0.35 },
    appAxes: { music: 1, feed: 0.12, maps: 0.1 },
    surprise: 0.42
  },
  {
    id: "app-maps-1",
    title: "Maps & local life",
    hint: "Routes, places, transit — demo of maps axis weighting.",
    tags: { routine: 0.55, energy: 0.4, nature: 0.35 },
    appAxes: { maps: 1, shop: 0.25, tool: 0.2 },
    surprise: 0.38
  },
  {
    id: "app-health-1",
    title: "Health & sleep rhythm",
    hint: "Rest context boosts health / music axes.",
    tags: { body: 0.9, calm: 0.35, routine: 0.4 },
    appAxes: { health: 1, music: 0.2 },
    surprise: 0.48
  },
  {
    id: "app-read-1",
    title: "Reading & news backlog",
    hint: "Long dwell + positive feedback ≈ finish signal.",
    tags: { mind: 0.85, calm: 0.55, routine: 0.35 },
    appAxes: { read: 1, tool: 0.2 },
    surprise: 0.5
  },
  {
    id: "app-social-1",
    title: "Chat & close circles",
    hint: "IM and small groups — decoupled from short-video feed axis.",
    tags: { social: 0.95, routine: 0.4, calm: 0.25 },
    appAxes: { social: 1, feed: 0.15, tool: 0.2 },
    surprise: 0.35
  },
  {
    id: "app-photo-1",
    title: "Photo & visual creation",
    hint: "Likes raise create tags and photo axis together.",
    tags: { create: 0.9, play: 0.45, mind: 0.35 },
    appAxes: { photo: 1, feed: 0.18, tool: 0.22 },
    surprise: 0.68
  },
  {
    id: "app-tool-1",
    title: "Notes, docs & productivity",
    hint: "Tasks, boards, timers — tool + mind profile.",
    tags: { mind: 0.75, routine: 0.65, create: 0.35 },
    appAxes: { tool: 1, read: 0.2, social: 0.12 },
    surprise: 0.45
  },
  {
    id: "app-shop-1",
    title: "Shopping & deals",
    hint: "Shop axis tied to routine; manual pins help cold start.",
    tags: { routine: 0.8, mind: 0.3, energy: 0.25 },
    appAxes: { shop: 1, feed: 0.2, maps: 0.15 },
    surprise: 0.55
  },
  {
    id: "web-excalidraw",
    title: "Excalidraw — hand-drawn whiteboard",
    hint: "Extend meetings with collaborative sketches; runs in browser.",
    externalUrl: "https://excalidraw.com",
    tags: { create: 0.85, mind: 0.55, play: 0.35, calm: 0.25 },
    appAxes: { tool: 0.55, read: 0.2, social: 0.12 },
    surprise: 0.72
  },
  {
    id: "web-diagrams",
    title: "diagrams.net — flowcharts & UML",
    hint: "Swimlanes, UML, network diagrams; save locally or to cloud.",
    externalUrl: "https://app.diagrams.net",
    tags: { create: 0.75, mind: 0.65, routine: 0.35 },
    appAxes: { tool: 0.5, read: 0.18, social: 0.1 },
    surprise: 0.58
  },
  {
    id: "web-vscode-dev",
    title: "VS Code for the Web",
    hint: "Quick edits in the browser; good for tiny patches.",
    externalUrl: "https://vscode.dev",
    tags: { mind: 0.8, create: 0.55, routine: 0.3 },
    appAxes: { tool: 0.85, read: 0.15, social: 0.08 },
    surprise: 0.65
  },
  {
    id: "web-regex101",
    title: "regex101 — regex debugger",
    hint: "Test patterns before production scripts.",
    externalUrl: "https://regex101.com",
    tags: { mind: 0.85, create: 0.35, calm: 0.3 },
    appAxes: { tool: 0.7, read: 0.12 },
    surprise: 0.55
  },
  {
    id: "web-tinypng",
    title: "TinyPNG — image compression",
    hint: "Shrink PNG/JPEG before sharing.",
    externalUrl: "https://tinypng.com",
    tags: { routine: 0.55, create: 0.45, body: 0.2 },
    appAxes: { photo: 0.75, tool: 0.35, feed: 0.1 },
    surprise: 0.48
  },
  {
    id: "web-ilovepdf",
    title: "iLovePDF — merge & split PDFs",
    hint: "Common PDF ops in browser; assess privacy before uploading sensitive files.",
    externalUrl: "https://www.ilovepdf.com",
    tags: { routine: 0.65, mind: 0.45, create: 0.3 },
    appAxes: { tool: 0.65, read: 0.25 },
    surprise: 0.5
  },
  {
    id: "web-photopea",
    title: "Photopea — browser image editor",
    hint: "Layers and masks for light edits; heavy work stays in desktop apps.",
    externalUrl: "https://www.photopea.com",
    tags: { create: 0.9, play: 0.35, mind: 0.3 },
    appAxes: { photo: 0.85, tool: 0.3 },
    surprise: 0.68
  }
];
