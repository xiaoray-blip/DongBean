import {describeLook as describe} from "../lib/identity";
export const hairstyles={cascade:"双叶",bob:"小芽",twin:"四叶草",silk:"弯叶"} as const;
export const hair={jade:["奶油白","#faefdf","#fbf4e6"],rose:["蜜桃粉","#feb5aa","#f9b3a2"],mist:["云雾紫","#dad2ef","#d6c2df"],gold:["杏仁黄","#ffdd98","#ffd481"]} as const;
export const pins={star:"星星",leaf:"嫩叶",bloom:"小花",none:"无"} as const;
export const coats={cape:"斜挎包",classic:"领结",hood:"连帽衫",scarf:"围巾"} as const;
export function describeLook(t:string){
 const map:Record<string,string>={"奶油白":"夜青","蜜桃粉":"栗红","云雾紫":"月白","杏仁黄":"蜜糖","双叶":"长卷","小芽":"短发","四叶草":"马尾","弯叶":"长发","斜挎包":"披肩","小花":"樱花","嫩叶":"新芽","无装饰":"无发饰"};
 return describe(t.replace(/奶油白|蜜桃粉|云雾紫|杏仁黄|双叶|小芽|四叶草|弯叶|斜挎包|小花|嫩叶|无装饰/g,k=>map[k]));
}
