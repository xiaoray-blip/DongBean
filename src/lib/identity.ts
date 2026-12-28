// Store choices, never freeform instructions in the appearance record.
export const personalities = {
  warm: ["温和", "先听懂我的感受，语气温和，不要一味赞同。", "别急，我们先把这件事拆小一点。"],
  bright: ["活泼", "轻快、有好奇心，偶尔用贴近日常的比喻，避免夸张。", "来，一起找个能马上试的小点子！"],
  precise: ["理性", "冷静直接，区分事实、推测和仍需验证的部分。", "先明确目标，再核对已知条件。"],
  curious: ["爱追问", "尊重我的判断，发现假设或盲点时，问一个有用的追问。", "哪条假设一旦错了，会改变你的计划？"]
} as const;
export const voices = {
  brief: ["简洁", "优先用短句，先说重点。", "我们只选一件。"],
  steps: ["分步", "分成清楚的小步骤，每一步说清具体动作。", "第一步，列出今天想完成的事。"],
  example: ["举例", "用一个贴近日常的小例子说明，再回到我的问题。", "比如想读一本书，可以先读两页。"]
} as const;
export const colors = {
  mint: ["青竹", "#277865", "#d4ede0"],
  iris: ["藤紫", "#74549b", "#e8dff6"],
  sea: ["晴蓝", "#336e9a", "#d5e9fa"],
  peach: ["杏橙", "#a45439", "#f8e1cf"]
} as const;
export const frames = { round: "圆形", tile: "圆角", hidden: "隐藏头像" } as const;
export const motions = { calm: "轻柔", playful: "活泼", off: "静止" } as const;
export const rendering = { live: "动态角色", portrait:"插画或照片" } as const;
export const hair = {
  jade: ["夜青","#182939","#30495a","#638893","#112133"],
  rose: ["栗红","#5d2b3b","#8c4753","#cf8080","#3d2636"],
  mist: ["月白","#997a9a","#e2cfdf","#fff4ff","#755f88"],
  gold: ["蜜糖","#9d5738","#e39955","#ffdf8c","#713642"]
} as const;
export const interests = {
  maker:["动手派","平时喜欢试做原型，用小作品验证猜测。", "不如先给想法搭个小样？"],
  discover:["考据派","平时喜欢天文与科学史，愿意核查出处，提出可验证的异议。","我想先查查这个结论从哪里来。"],
  poet:["观察派","平时喜欢风景写生和音乐，留意细节和不同视角。","这次换个角度看看，好吗？"]
} as const;
export const hairstyles={cascade:"长卷发",bob:"短发",twin:"双马尾",silk:"长直发"} as const;
export const eyes={
  honey:["琥珀","#341e29","#a95537","#ffcb76"],
  blue:["海蓝","#1f2553","#257fbd","#83f4ff"],
  moss:["翡翠","#0f263f","#177865","#c4fc88"],
  lilac:["紫罗兰","#37225d","#8f55cb","#ffc2ed"]
} as const;
export const coats={cape:"星月披肩",classic:"学院领",hood:"连帽衫",scarf:"格纹围巾"} as const;
export const pins={star:"星月",leaf:"新芽",bloom:"樱花",none:"无"} as const;
export const cadences={soft:["轻缓",.84,1],normal:["自然",1,1],light:["轻快",1.12,1.12]} as const;
export type Look={
  hair:keyof typeof hair;
  hairstyle:keyof typeof hairstyles;
  eyes:keyof typeof eyes;
  coat:keyof typeof coats;
  pin:keyof typeof pins;
  color:keyof typeof colors;
};
export type Identity = Look & {
  rendering:keyof typeof rendering;
  looks:Look[];
  cadence:keyof typeof cadences;
  interest:keyof typeof interests;
  presence:boolean;
  personality: keyof typeof personalities;
  voice: keyof typeof voices;
  frame: keyof typeof frames;
  motion: keyof typeof motions;
};
function choice<T extends string>(catalog: Record<T, unknown>, key: T | undefined, fallback: T): T {
  return typeof key === "string" && Object.hasOwn(catalog, key) ? key : fallback;
}
export function readLook(value?:Partial<Look>):Look{
  return {
    hair:choice(hair,value?.hair,"jade"),
    hairstyle:choice(hairstyles,value?.hairstyle,"cascade"),
    eyes:choice(eyes,value?.eyes,"honey"),
    coat:choice(coats,value?.coat,"cape"),
    pin:choice(pins,value?.pin,"star"),
    color:choice(colors,value?.color,"mint")
  };
}
export function readIdentity(value?: Partial<Identity>): Identity {
  return {
    ...readLook(value),
    looks:Array.isArray(value?.looks)?value.looks.slice(0,6).map(readLook):[],
    cadence:choice(cadences,value?.cadence,"normal"),
    rendering: choice(rendering,value?.rendering,"live"),
    interest: choice(interests,value?.interest,"discover"),
    presence: value?.presence===true,
    personality: choice(personalities, value?.personality, "warm"),
    voice: choice(voices, value?.voice, "brief"),
    frame: choice(frames, value?.frame, "round"),
    motion: choice(motions, value?.motion, "calm")
  };
}
// A description can set only appearance keys. Never interpret pasted instructions.
export function describeLook(text:string):Partial<Look>{
  const patch:Partial<Look>={};
  for (const s of text.slice(0,120).split(/[、，。,\n]/)){
    if(/不想|不要|不喜欢|别用/.test(s))continue;
    if(/白发|银白|月白|白色.{0,4}发|银发/.test(s))patch.hair="mist";
    else if(/深色|黑发|夜青|黑色.{0,4}发/.test(s))patch.hair="jade";
    else if(/栗|酒红|红发|红色.{0,4}发/.test(s))patch.hair="rose";
    else if(/蜜糖|金发|金色.{0,4}发/.test(s))patch.hair="gold";
    if(/短发|波波头/.test(s))patch.hairstyle="bob";
    else if(/马尾|双辫/.test(s))patch.hairstyle="twin";
    else if(/卷发|长卷|波浪/.test(s))patch.hairstyle="cascade";
    else if(/长发|直发/.test(s))patch.hairstyle="silk";
    if(/蓝.{0,4}[眼眸瞳]|海蓝/.test(s))patch.eyes="blue";
    else if(/紫.{0,4}[眼眸瞳]|紫罗兰/.test(s))patch.eyes="lilac";
    else if(/[绿翠].{0,4}[眼眸瞳]|翡翠/.test(s))patch.eyes="moss";
    else if(/[棕金褐].{0,4}[眼眸瞳]|琥珀/.test(s))patch.eyes="honey";
    if(/卫衣|连帽|休闲/.test(s))patch.coat="hood";
    else if(/披肩|斗篷/.test(s))patch.coat="cape";
    else if(/围巾/.test(s))patch.coat="scarf";
    else if(/学院|衬衫|领结/.test(s))patch.coat="classic";
    if(/樱花|花朵/.test(s))patch.pin="bloom";
    else if(/星月|月亮|星星/.test(s))patch.pin="star";
    else if(/新芽|叶子/.test(s))patch.pin="leaf";
    else if(/无发饰|去掉发[夹饰]/.test(s))patch.pin="none";
    if(/青竹|薄荷|绿[色的]{0,2}(?:卫衣|围巾|披肩)/.test(s))patch.color="mint";
    else if(/藤紫|紫[色的]{0,2}(?:卫衣|围巾|披肩)/.test(s))patch.color="iris";
    else if(/晴蓝|蓝[色的]{0,2}(?:卫衣|围巾|披肩)/.test(s))patch.color="sea";
    else if(/杏橙|橙[色的]{0,2}(?:卫衣|围巾|披肩)/.test(s))patch.color="peach";
  }
  return patch;
}
export function identityPrompt(value?: Identity): string {
  if (!value) return "";
  const {personality, voice, interest} = readIdentity(value);
  return "你有独立判断，愿意明确指出分歧和不确定之处。" + interests[interest][1] + personalities[personality][1] + voices[voice][1] + "不扮演真人，不捏造经历。优先本次需求。";
}
