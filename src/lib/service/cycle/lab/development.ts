// No labels, examples or material are supplied by the calling service.
export type Engine="RE1"|"RE2"|"RE3"|"RE6"|"RE8";
export type Round=0|1;
export type Samples={
  RE1:[text:string,label:1|-1][];
  RE2:[cpu:number,memory:number,maxUnits:number][];
  RE3:[input:string,expected:string][];
  RE6:[rows:number,columns:number][];
  RE8:[panel:number,partner:number,width:number,height:number][];
};

// The two rounds have separate challenges. Training examples and observations
// used to estimate parameters are distinct from both development sets.
export const development:[Samples,Samples]=[{
  RE1:[["计算平均读数",1],["列的总和",1],["空行整理",-1],["给清单编号",-1],
    ["这列求均值",1],["清单排序",-1],["汇总数值",1],["清单去重",-1]],
  RE2:[[1,0,7],[0,4,5],[3,3,4],[6,0,5],[8,7,7],[10,8,3]],
  RE3:[[" b\n a \nb","a\nb"],["x\nx\ny","x\ny"],["A  B\nA B","A B"],
    ["  c \n  b\nb","b\nc"],["S10\nS2\nS2","S2\nS10"],[" c   d ","c d"]],
  RE6:[[2,3],[3,5],[5,2],[6,1],[7,4],[8,2]],
  RE8:[[0,-1,1300,610],[2,-1,1500,1200],[2,1,1200,600],[0,3,1100,1130],
    [2,1,1050,570],[0,3,1320,1150]]
},{
  RE1:[["整理重复项",-1],["这组的中位数",1],["重排各项顺序",-1],["统计测量结果",1],
    ["行尾去空格",-1],["汇总一组读数",1],["按序号排列",-1],["总和是多少",1]],
  RE2:[[0,0,7],[2,2,4],[5,0,3],[0,9,3],[10,4,5],[16,16,7]],
  RE3:[[" k \n k\nj","j\nk"],["A\tB\n A B \nA  B","A B"],["M9\nM1\nM9","M1\nM9"],
    ["  Z   2\nZ  1","Z 1\nZ 2"],["b   1\nb 1\n a","a\nb 1"],["alpha\nalpha","alpha"]],
  RE6:[[2,6],[4,2],[5,3],[9,5],[11,1],[8,6]],
  RE8:[[2,1,1080,620],[2,1,1190,570],[0,3,1110,1170],[0,3,1250,1200],
    [2,-1,1510,1210],[0,-1,1320,1110],[2,1,1380,650]]
}];

export const lessons:[Samples["RE1"],Samples["RE1"]]=[[
  ["求平均",1],["排除空行",-1],["计算总和",1],["编号各项",-1],["记录的均值",1],
  ["排序各项",-1],["汇总各项",1],["清单逐行去重",-1]
],[
  ["求出平均值",1],["结果去重",-1],["累计总和",1],["按名称排序",-1],
  ["中位数计算",1],["整理空行",-1],["统计读数",1],["末尾去空格",-1],
  ["列均值",1],["合并重复项",-1],["读数汇总",1],["调整顺序",-1],
  ["统计极差",1],["添加序号",-1],["求一组的中位数",1],["重新编号",-1]
]];

// Shapes used for observing the bundled table serializer, never user tables.
export const observations:[Samples["RE6"],Samples["RE6"]]=[
  [[2,2],[3,4],[5,1],[7,2],[8,5],[10,3],[3,4]],
  [[2,4],[4,7],[5,5],[6,3],[7,1],[10,4],[11,5],[6,3]]
];
