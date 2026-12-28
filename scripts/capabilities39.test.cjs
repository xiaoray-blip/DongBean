"use strict";
const {test,before}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs");
const ts=require("typescript");
const root=path.resolve(__dirname,"..");

let capabilities39,capability39;
before(async()=>{
  const {outputFiles:[{contents}]}=require("esbuild").buildSync({
    entryPoints:[path.join(root,"src/lib/capabilities39.ts")],bundle:true,format:"esm",platform:"node",write:false
  });
  ({capabilities39,capability39}=await import("data:text/javascript;base64,"+Buffer.from(contents).toString("base64")));
});

test("operation names cannot cross the classification boundary through prototypes, coercion or mutation",()=>{
  assert.equal(Object.getPrototypeOf(capabilities39),null);
  assert(Object.isFrozen(capabilities39));
  for(const op of [...Object.getOwnPropertyNames(Object.prototype),""," ask","ASK","ask\0","runArbitrary","未知",
    null,undefined,1234,Symbol("ask"),["ask"],{op:"ask"},{toString(){throw Error("do not coerce")}}])
    assert.equal(capability39(op),undefined);
  assert.throws(()=>{capabilities39.ask.kind="control"},TypeError);
  assert.throws(()=>{capabilities39.foreign=capabilities39.ask},TypeError);
  for(const [op,spec] of Object.entries(capabilities39)){
    assert.match(op,/^[a-z][A-Za-z0-9]+$/);
    assert.equal(spec,capability39(op));
    assert(Object.isFrozen(spec));
    assert.match(spec.domain,/^[a-z][a-zA-Z]*$/);
    assert.match(spec.label,/\p{Script=Han}/u);
    assert(["observe","action","background","approval","control"].includes(spec.kind));
  }
});

test("a grant, feedback, scheduled mission, confirmation or status read is not a completed capability",()=>{
  const expected={
    action:["read","search","resource","study","document","bench","experiment","calculate","program","desktopTransfer","trainNext","inventNative","invent","tool","useSoftware","play","flow","ask"],
    observe:["status","missionStatus","windowRoutes","cycleStatus","nativeStatus","needContext","growth","humanStatus"],
    control:["needFeedback","visit","mission","windowGrant","windowRevoke","grantSession","selectModel","stop","cycleDecide","humanStart","humanTry","humanReview","humanEnd","humanUndo","humanForget","humanUse"],
    approval:["confirm"],background:["tick"]
  };
  for(const [kind,ops] of Object.entries(expected))
    for(const op of ops)assert.equal(capability39(op)?.kind,kind,op);
});

// Collect names from the actual dispatch syntax, independent of the metadata.
// Do not execute any host, native, training or synchronisation handler here.
const sources={
  "src/lib/coreV2.ts":[],
  "src/lib/needSession.ts":["interviewOps"],
  "src/lib/humanCycle.ts":["actions"],
  "src/lib/humanRuntime39.ts":["humanOps39"],
  "scripts/engine.cjs":[],
  "electron/companion.cjs":[],
  "electron/continuityV3.cjs":["ops"],
  "electron/platformV4.cjs":["operations"],
  "electron/deskV5.cjs":["commands"],
  "electron/routesV8.cjs":["commands"],
  "electron/practiceV5.cjs":["actions"],
  "electron/projectsV7.cjs":["keys"],
  "electron/refineV5.cjs":["operations"]
};

function dispatched(file,tables){
  const names=new Set();
  const source=ts.createSourceFile(file,fs.readFileSync(path.join(root,file),"utf8"),ts.ScriptTarget.Latest,true,
    file.endsWith(".ts")?ts.ScriptKind.TS:ts.ScriptKind.JS);
  assert.equal(source.parseDiagnostics.length,0,file);
  function literal(n){if(n&&ts.isStringLiteralLike(n))names.add(n.text)}
  function op(n){
    return n&&(ts.isPropertyAccessExpression(n)&&n.name.text==="op"||
      ts.isIdentifier(n)&&(n.text==="op"||n.text==="code"&&file==="electron/continuityV3.cjs"));
  }
  function table(n){
    if(ts.isParenthesizedExpression(n)||ts.isAsExpression(n)||ts.isSatisfiesExpression(n))return table(n.expression);
    if(ts.isNewExpression(n)||ts.isCallExpression(n))return table(n.arguments[0]);
    if(ts.isArrayLiteralExpression(n))n.elements.forEach(literal);
    else if(ts.isObjectLiteralExpression(n)){
      for(const p of n.properties){
        if(ts.isSpreadAssignment(p))continue; // window routes are read from their own module
        assert(ts.isIdentifier(p.name)||ts.isStringLiteral(p.name),file);
        names.add(p.name.text);
      }
    }else assert.fail("Unexpected dispatcher table in "+file);
  }
  function visit(n){
    if(ts.isVariableDeclaration(n)&&ts.isIdentifier(n.name)&&tables.includes(n.name.text)&&n.initializer)table(n.initializer);
    if(ts.isSwitchStatement(n)&&op(n.expression))
      for(const c of n.caseBlock.clauses)if(ts.isCaseClause(c))literal(c.expression);
    if(ts.isBinaryExpression(n)&&[ts.SyntaxKind.EqualsEqualsEqualsToken,ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(n.operatorToken.kind)){
      if(op(n.left))literal(n.right);
      if(op(n.right))literal(n.left);
    }
    if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==="includes"&&
      ts.isArrayLiteralExpression(n.expression.expression)&&op(n.arguments[0]))table(n.expression.expression);
    ts.forEachChild(n,visit);
  }
  visit(source);
  return names;
}

test("every dispatched operation on desktop, headless, core and delegated platforms has a classification",t=>{
  const names=new Set();
  for(const [file,tables] of Object.entries(sources)){
    const found=dispatched(file,tables);
    assert(found.size>0,"No routes found in "+file);
    for(const op of found){
      assert.ok(capability39(op),"Missing "+op+" in "+file);
      names.add(op);
    }
  }
  assert(names.size>=189,"unexpected loss of dispatcher coverage");
  assert.deepEqual(Object.keys(capabilities39).filter(k=>!names.has(k)),[]);
  t.diagnostic(names.size+" distinct operation names across "+Object.keys(sources).length+" dispatchers and route tables");
});
