// node tools/eval/knowledge.mjs [--propose | --confirmed]
// The CLI uses only the embedded synthetic collection. In the desktop app,
// the same evaluator runs against the authorized in-memory collection.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { mergeCorpus } from "../../server/lib/corpusGate.mjs";
import { extractMarkdown } from "../../server/lib/extractMarkdown.mjs";
import { evaluateKnowledge, proposeQuestions } from "../../server/lib/knowledgeEval.mjs";

// Eight articles per topic deliberately share context. The answer depends
// on the specific case in the middle, not just a match to the topic.
// Cases are [public path, title, article body, optional independent question].
const collections = [
  {
    theme: "photography",
    intro: "摄影小组在同一条河岸步道上做了一次傍晚练习。沿途既有运动的人群，也有水面反射的天空、静止的桥墩和刚亮起来的路灯。每位成员从中选一个主体，先拍下环境全景，再改变取景范围。记录中写清所用镜头、快门时间、对焦位置和现场光线，同时保留一张自动曝光的照片作为对照。",
    review: "回到教室后，大家按相同尺寸观察照片，先检查主体，再看背景里的细节有没有抢走注意力。放大局部时，既看轮廓的清晰程度，也看明暗过渡是否自然。最后把拍摄顺序打乱，请没有参加现场练习的同学挑选能清楚表达意图的画面，并说明理由。这样的比较有助于区分操作带来的变化和光线本身的变化。",
    cases: [
      ["portrait", "桥边人物的亮度", "逆光人像中的天空很亮，人脸容易变暗。拍摄者先让模特站在树荫边缘，观察眼窝和下巴的阴影，再用浅色反光板把光线送回脸部。移动反光板时留意眼睛里的高光，避免出现刺眼的亮斑。若背景仍然太亮，稍微调整取景角度，让远处树冠遮住最亮的那片天空。",
        "拍逆光人像时，如何给偏暗的脸部补光又保留天空层次？"],
      ["rider", "把速度留在背景里", "一辆自行车从桥头经过。为了让骑手相对清楚、栏杆形成平行的拖影，摄影者尝试追随拍摄。镜头提前跟上移动的车身，按下快门时保持平稳转动，曝光结束后仍沿原方向移动片刻。一次练习里只改变快门速度，比较头盔边缘和背景横线，找出适合当天车速的设置。",
        "骑车人清晰而背景有横向拖影，按快门前后相机怎么移动？"],
      ["stream", "溪水与石头的动静对照", "小溪的白色浪花在短曝光中显得零碎。把相机固定在三脚架上，延长曝光，能让流动的水面连成柔和的丝带，岸边石头则保持清晰。白天光线太强时可以使用减光镜。先试拍一张检查浪花是否过曝，再根据流速调整时间，避免把全部水纹都抹平。",
        "想让水流呈丝绸感，白天太亮无法延长曝光怎么办？"],
      ["stitch", "桥头的宽幅拼图", "拍摄全景接片时，近处的栅栏和远处的桥墩常在接缝处错位，这是视差造成的。测试时寻找镜头合适的旋转中心，让近景和远景的相对位置在转动时尽量稳定。固定曝光和白平衡，相邻两张留出足够重叠，最后检查栏杆线条能否连续衔接。",
        "多张照片拼全景，接缝处的近景栏杆为什么对不上远处的桥墩？"],
      ["glass", "隔窗观察河面", "游客中心的玻璃窗把室内灯光映到河景上。摄影者让镜头贴近窗面，并用深色布遮住镜头周围进入的室内光。改变拍摄角度，再缓慢转动偏振镜，观察倒影的变化。遇到夹层玻璃产生的彩纹时，先取下滤镜拍一张对比，判断是否值得使用。",
        "隔着玻璃拍室外，怎样减弱室内灯光的倒影？"],
      ["flowers", "风里的一小束花", "微距拍摄时景深很浅，花蕊清楚而花瓣边缘模糊。无风的片刻可以固定机位，分几次把焦点从最近的花瓣移到较远的花蕊，再把清楚的区域合成一张照片。若花朵一直摇动，多张照片就很难精确对齐，此时更适合用较快的快门抓住一个瞬间。",
        "微距拍花要合成多个焦点，为什么风大会影响结果？"],
      ["lights", "夜色中的车灯线条", "夜幕降临后，桥面的车灯可以连成弯曲光轨。相机对准桥身的固定标志后锁定焦点，等车辆进入弯道再开始长曝光。快门结束得过早，线条会在画面中间断开。若亮部连成一片，试着缩小光圈，并等待车流较疏时再拍。",
        "拍桥上车流，车灯光轨到画面中间就断了，该调整什么？"],
      ["silhouette", "夕阳下的剪影", "把人物安排在开阔明亮的天空前面，按背景天空的亮度确定曝光，就能让主体变成深色剪影。此时衣服的颜色不再突出，人物轮廓和姿势更重要。让手臂和身体留出一点空隙，同时避开路灯和树枝的交叉，画面中的动作会更容易辨认。"]
    ]
  },
  {
    theme: "science",
    intro: "天文社的观测日志分为现场速记和事后核对两部分。现场只记录能看见的现象，写下时间、方向、天气和使用的器材。回到室内再把草图与星图放在一起，给目标补上名称。不同小组站在同一片操场上，前方有树梢和建筑物，观察低空目标时需要注意这些遮挡。",
    review: "整理这次记录时，指导员让大家先说出图中发生了什么变化，再讨论原因。两位同学分别校对时间和方位，另一个人检查每张图的比例与朝向。若几次记录互相矛盾，就在下次晴朗的夜晚重复相同的观察。跨越多天的图表能够帮助大家把短暂的天气影响与天体本身的运动分开。",
    cases: [
      ["lunar", "月面上移动的阴影", "观察月球表面的环形山时，明暗交界线附近的地形格外清楚。那里的阳光斜照，山脊在谷底投出很长的影子，细小的起伏也因此容易分辨。满月虽然很亮，从地球看过去阴影却很短。连续几晚描出同一座环形山的轮廓，就能比较光照角度对地貌的影响。",
        "月球上的环形山为何在明暗交界处比满月时更容易看清？"],
      ["planet", "辨认行星的视运动", "把火星的位置逐晚标在背景恒星之间，会发现它在某段时间里沿着原先的反方向移动。这种逆行与地球和火星绕太阳运行的速度不同有关。当地球从内侧赶过火星时，视线方向发生变化，远处的星空便成了测量这段表观折返的参照。",
        "火星在背景恒星间看起来倒着走，和地球的运动有什么关系？"],
      ["pole", "北边夜空里的圆弧", "长时间连续记录北方星空，可以看见许多恒星的轨迹围绕同一中心画弧。这个中心是北天极，靠近北极星，但两者之间仍有一小段距离。地球自转使星空产生这种表观运动。把相同时间内离中心较远的星迹与附近的短弧作比较，能直观看出它们的长度差异。",
        "北方星轨绕着哪个点旋转，它和北极星完全重合吗？"],
      ["meteor", "从短亮线寻找来处", "一场流星雨中，流星可以出现在天空的不同角落。将每条亮线沿着运动方向反向延长，延长线常汇集在一小片天区，这就是辐射点。它来自透视效果。属于同一群的流星体以近似平行的方向进入大气层，远处的轨迹就像铁轨一样看似相交。",
        "流星散布在不同方向，怎样从飞行轨迹找出流星雨的辐射点？"],
      ["twinkle", "低空星光的闪动", "刚升起的亮星在地平线附近忽明忽暗，有时还会迅速变换颜色。星光穿过温度和密度不断变化的空气时，传播方向会发生细微偏折。低空方向经过的大气路径更长，闪烁往往更明显。行星有可分辨的视圆面，不同部位的亮度起伏可以部分抵消。",
        "地平线附近的恒星为什么闪烁得厉害，而行星通常稳一些？"],
      ["moons", "木星身边的小光点", "透过小望远镜看木星，附近有时排列着几个细小的亮点。它们中的一些是伽利略卫星。逐晚描下光点在木星两侧的位置，可以看出它们来回移动的规律。某颗卫星暂时消失，可能是转到木星背后，也可能是进入了木星投下的影子。",
        "木星旁的卫星有时少了一颗，除了被木星遮住还有什么原因？"],
      ["cluster", "双筒镜中的疏散星团", "昴星团中的亮星分布在较大的天区。寻找它时，低倍率双筒望远镜能提供较宽的视场，许多成员星可以同时出现在画面中。换成高倍率目镜后，虽然容易分辨靠得很近的星点，却可能只看到星团中心的一小部分，失去对整体形状的判断。",
        "看昴星团的整体轮廓，为什么要先试低倍率的双筒望远镜？"],
      ["shadow", "月食过程的颜色", "月球进入地球本影后，有时依旧能看见暗红色的月面。部分阳光穿过地球边缘的大气层，被折射进阴影区域。较短波长的光更容易散射，留下的红光照到月球上。记录不同阶段的色调时，观察者还会注意薄云是否刚好掠过月亮。"]
    ]
  },
  {
    theme: "read",
    intro: "The town library is preparing a small exhibition about the old railway station. The archive includes photographs, maps, notebooks and sound recordings. Each table has an original item, a copy for visitors and a short note on how the librarian prepared them.",
    review: "At the end of the session a second librarian compares the display with the catalog. The team records any differences in a short worksheet before returning the original to its shelf.",
    cases: [
      ["binding", "Opening a bound volume", "The stitched notebook would not open flat. A foam cradle held both covers at a comfortable angle, supporting the spine while a camera above the table photographed each page. A narrow strip of clear film kept a loose page from curling into the frame.",
        "How can the archive photograph a fragile notebook without forcing the spine flat?"],
      ["folds", "A map in sections", "The station map was wider than the scanner bed. The team scanned overlapping sections at the same scale and joined them using the printed grid lines. A straight track crossing the seam made a useful check for accidental distortion.",
        "Which landmarks help align overlapping scans of a large railway map?"],
      ["tones", "Keeping a neutral reference", "A gray card was included beside the first print in every batch of color photographs. It provided a neutral reference for comparing the color balance as the light changed. The exhibit copy was cropped after the comparison so that only the photograph remained.",
        "What was placed next to the first print to check color balance as the light changed?"],
      ["recording", "A transcript that follows the sound", "For a recording of the station bell the archivist added a time stamp at each change of speaker in the transcript. Visitors could jump from a quotation to the exact point in the sound recording and listen to the tone of voice in context.",
        "How can a listener jump from a quotation in the transcript to the corresponding audio?"],
      ["labels", "When the date is uncertain", "A photograph carried two conflicting dates on its back. Instead of guessing a year, the librarian transcribed both dates and noted which one came from the photographer and which was added by a later collector. The display label described the disagreement.",
        "What should the catalog say if a photograph has two conflicting dates?"],
      ["proof", "Checking machine transcription", "The timetable had been converted into text by optical character recognition. Narrow columns caused the software to join adjacent departure times. A volunteer traced each row with a paper guide while a colleague compared the digits with the printed timetable.",
        "Why did character recognition merge adjacent departure times on the timetable?"],
      ["copies", "Different uses for a master image", "The archivist kept the original scan at full resolution and made a smaller image for the visitor display. Adjustments to contrast and cropping were recorded with the smaller copy, leaving the master available for a future exhibition."],
      ["order", "Preserving an album sequence", "Loose prints came in a numbered album. Before moving any photograph, the librarian recorded its page and position. A picture of each complete page preserved the order and the captions beside the individual photographs."]
    ]
  }
];

export function syntheticKnowledge(now = Date.UTC(2026, 10, 1)) {
  let rows = [];
  const questions = [];
  for (const group of collections) {
    for (const [slug, title, body, question] of group.cases) {
      const url = "https://docs.example.org/articles/" + slug;
      const article = extractMarkdown("<html><head><title>" + title + "</title></head><body><article>" +
        [group.intro, body, group.review].map(value => "<p>" + value + "</p>").join("") +
        "</article></body></html>");
      if (!article) throw Error("Invalid synthetic article");
      const next = mergeCorpus(rows, { url, theme: group.theme, quality: "A", label: "pos", textLen: article.textLen },
        article, now - 1000);
      if (next.length !== rows.length + 1) throw Error("Invalid synthetic collection");
      rows = next;
      // The answer key is authored alongside the article, before retrieval.
      if (question) questions.push({ id: rows.find(row => row.data.url === url).id, question, confirmed: true });
    }
  }
  return { rows, questions, now };
}

function run(args) {
  const mode = args[0];
  if (args.length > 1 || (mode && !["--propose", "--confirmed"].includes(mode))) {
    throw Error("Invalid arguments");
  }
  const { rows, questions, now } = syntheticKnowledge(mode ? Date.now() : undefined);
  if (mode === "--propose") return proposeQuestions(rows, now);
  const items = mode === "--confirmed" ? JSON.parse(readFileSync(0, "utf8").trim()) : questions;
  if (!Array.isArray(items)) throw Error("Expected a question list");
  const report = evaluateKnowledge(rows, items, now);
  if (!mode && (report.total !== questions.length || report.recall < 0.6)) process.exitCode = 1;
  return { synthetic: true, articles: rows.length, metric: "source-recall@5", citationAccuracy: null, ...report };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { console.log(JSON.stringify(run(process.argv.slice(2)))); }
  catch {
    // Do not repeat any submitted text or local paths on error.
    console.error("Knowledge evaluation failed. Use no arguments, --propose or --confirmed with a JSON array on stdin.");
    process.exitCode = 1;
  }
}
