import type {Recipe} from './world/recipe';
import type {Part} from '../lib/service/adaptive/geometry';
import type {Solid} from './beanRaster';
export interface Island {
  decorate(parts:readonly Part[],recipe?:Recipe):void;
  run(active:boolean):void;edit(value:boolean):void;approach(i:number):void;reset():void;dispose():void;
}
export function createWorld(o:{
 el:HTMLCanvasElement; items:readonly {id:string;kind:string}[]; labels:(HTMLButtonElement|null)[];
 pose:(t:number,yaw:number,stride:number)=>Solid[]; choose:(id:string)=>void;
 askBean?:()=>void; feedback:(key:"lost"|"pick")=>void;reduced:boolean;layout:Map<string,[number,number]>
}):Island;
export function createPreview(el:HTMLCanvasElement):{draw(parts:readonly Part[],yaw:number,pitch:number,zoom:number,recipe:Recipe):void;dispose():void};
