import type {CycleReceipt} from "../../platform/contract";
import type {StudyContext} from "../lab/lessons";
import {qualifyData,type Aggregate} from "./filter";

// D10 → B0. This side channel is deliberately absent from serializable
// StudyContext. Copying a receipt, selection or context cannot create a vote.
const checked=new WeakSet<StudyContext>();
export const takeCorrection=(context:StudyContext)=>checked.delete(context);

// Owned by one task cycle. Never put this on a saved design, in undo
// history, in the host feedback journal, or on a new goal revision.
export class DecisionEvidence{
  private scope?:{version:number;day:string};
  private delivery?:WeakMap<CycleReceipt,number>;
  constructor(private readonly today=()=>new Date().toDateString()){}

  clear(){this.scope=undefined;this.delivery=undefined}

  note(allowed:boolean,version:number,consume:()=>boolean){
    this.clear();
    if(allowed===true&&Number.isSafeInteger(version)&&version>0&&consume()===true)
      this.scope={version,day:this.today()};
  }

  // Bind only a fully delivered, still undecided run, and only after all
  // participating capabilities have independently passed the learning gate.
  deliver(allowed:boolean,receipt:CycleReceipt,sample?:Aggregate){
    if(!this.scope)return;
    if(allowed!==true||!sample){this.clear();return}
    const data=qualifyData(true,sample),e=receipt.evaluation;
    if(!data||!e||this.scope.day!==this.today()||this.scope.version!==receipt.version||
      receipt.version!==e.goalVersion||receipt.journalIncomplete||receipt.outcome!=="unknown"||
      receipt.canStudy!==true||!receipt.runId||e.feedback!=="pending"||
      (e.origin!=="design"&&e.origin!=="revise")||e.execution!=="verified"||
      e.expectedViews<=0||e.expectedViews!==e.deliveredViews){this.clear();return}
    this.delivery=new WeakMap([[receipt,data.key]]);
  }

  // One admission only. Fresh study permission and the current consent
  // window must still agree with that exact delivered receipt.
  submit(allowed:boolean,receipt:CycleReceipt,context:StudyContext){
    const scope=this.scope,delivery=this.delivery;
    this.clear();
    if(allowed!==true||!scope||!delivery||scope.day!==this.today()||
      !delivery.has(receipt)||scope.version!==context.version||scope.version!==context.goalVersion||
      context.execution!=="verified"||context.deliveredViews!==context.expectedViews)return;
    const data=qualifyData(true,context.sample);
    if(data&&data.key===delivery.get(receipt))checked.add(context);
  }
}
