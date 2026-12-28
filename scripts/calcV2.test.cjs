const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {createCalc}=require("../electron/calcV2.cjs");
const py=process.env.DONGBEAN_PYTHON||path.resolve(__dirname,"..",".venv",process.platform==="win32"?"Scripts/python.exe":"bin/python");
const root=path.resolve(__dirname,"../tools/companion");
const python={skip:!fs.existsSync(py)?"未安装配置的 Python 运行环境":false};
const engine=()=>createCalc({py,root});
test("拒绝用户路径、附加参数、过长代码和非文本数据",async()=>{
  const c=engine();
  for(const payload of [null,{code:"1",data:"",path:"main.py"},{code:"1",data:[]},
    {code:"1".repeat(4097),data:""},{code:"",data:""},{code:"1",data:"0".repeat(24001)}])
    await assert.rejects(c.run(payload),/代码或数据无效/);
  assert.equal(c.busy(),false);
});
test("数值计算、列表、条件、循环、参数扫描与统计可直接使用",python,async()=>{
  const c=engine(),run=(code,data="")=>c.run({code,data});
  assert.equal(await run("a = 0\nfor n in range(10):\n    a += n ** 2\nprint(a)\nmean(data)","1，2,3"),"285\n2.0");
  assert.equal(await run("for x in data:\n    if x >= 0:\n        print(sqrt(x))\n    else:\n        print(abs(x))","-3 4 25"),"3\n2.0\n5.0");
  assert.equal(await run("print(round(sin(pi / 2), 2))\nprint([1,2,3][-1])\nmedian(data)","1,9;3"),"1.0\n3\n3");
  assert.equal(await run("print(round(mean(data),4))\nprint(median(data))\nround(stdev(data),4)","12.4,12.1,12.3,12.6,12.2"),"12.32\n12.3\n0.1924");
  assert.equal(await run("total = 0\nfor x in data:\n    total += x ** 2\nround(sqrt(total / len(data)), 6)","3 4 5"),"4.082483");
});
test("只解析白名单节点，拒绝不支持的调用、不可达分支、导入和对象操作",python,async()=>{
  const c=engine();
  for(const code of ["import math","data.append(1)","if 0:\n    import math\n1","unknown(1)","data[0] = 3",
    "data = 2","while 0:\n    print(1)","[x for x in data]","'text'","a = [data]","(lambda x:x)(1)"])
    await assert.rejects(c.run({code,data:"2 3"}),/不支持|只能|需要|只可|不能/);
});
test("限制嵌套、非有限值、指数、循环累计量和输出，并隔离相邻请求",python,async()=>{
  const c=engine();
  for(const code of ["1e99","3 ** 20","1 / 0","range(4097)","[1] * 100000", "1+".repeat(100)+"1",
    "for x in range(4096):\n    sum(range(1000))","for x in range(4096):\n    print(100000)"])
    await assert.rejects(c.run({code,data:""}));
  await assert.rejects(c.run({code:"mean(data)",data:"1,2,x"}),/输入仅接受数字/);
  assert.equal(await c.run({code:"x = 42\nx",data:""}),"42");
  await assert.rejects(c.run({code:"x",data:""}),/变量尚未赋值/);
});
test("执行中拒绝重入，可以手动取消并重新开始",python,async()=>{
  const c=engine(),job={code:"1",data:""};
  const first=c.run(job);assert.equal(c.busy(),true);
  await assert.rejects(c.run(job),/当前数值计算/);
  c.stop();await assert.rejects(first,/已停止本次/);
  assert.equal(c.busy(),false);
  assert.equal(await c.run(job),"1");
});
