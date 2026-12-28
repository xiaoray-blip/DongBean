export const presets={house:"小屋",tree:"树木",bridge:"桥梁",rocket:"火箭",tower:"高塔",chair:"椅子"} as const;
export type Preset=keyof typeof presets;
export const validPreset=(value:unknown):value is Preset=>typeof value==="string"&&Object.hasOwn(presets,value);

const subjects:ReadonlyArray<[RegExp,Preset]>=[
  [/^(?:房屋|房子|小屋|小木屋|屋子|小房子)$/,"house"],
  [/^(?:树|小树|树木|松树)$/,"tree"],
  [/^(?:桥|小桥|桥梁|拱桥)$/,"bridge"],
  [/^(?:小火箭|火箭)$/,"rocket"],
  [/^(?:塔|高塔|小塔)$/,"tower"],
  [/^(?:椅子|小椅子|座椅)$/,"chair"]
];

// Accept an explicit, single construction goal only. Never use this shortcut
// to bypass refusals or treat a tutorial, file or a compound prompt as a scene.
export function sceneRequest(text:string):Preset|undefined{
  const input=text.normalize("NFKC").replace(/\s+/g,"").replace(/[。!]+$/,"");
  if(input.length>64)return;
  const parts=/^(?:请|麻烦)?(?:帮我|我想要?|给我|我要|想)?(?:(?:在|给|为)(?:我的)?(?:3D)?小岛上?)?(?:摆放|放置|放|搭建|搭|建造|建|设计|创建|生成|做|画|添加|加)(?:上|出)?(?:一?[个座栋棵把艘枚张间幢])?(?:3D|三维|立体)?([\u4e00-\u9fa5]+?)(?:的?(?:3D|三维)?模型|布景)?(?:吧)?$/i.exec(input);
  if(!parts||!/3d|三维|立体|小岛|布景|模型/i.test(input))return;
  return subjects.find(([pattern])=>pattern.test(parts[1]))?.[1];
}
