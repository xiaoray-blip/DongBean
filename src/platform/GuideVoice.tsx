import {useEffect,useState} from "react";

// No microphone, cloud synthesis, automatic playback on launch or saved text.
export function GuideVoice({line,muted}:{line:string;muted:boolean}){
  const [on,toggle]=useState(false);
  const [voice,choose]=useState<SpeechSynthesisVoice>();
  const [unavailable,fail]=useState(false);
  useEffect(()=>{
    const synth=window.speechSynthesis;
    if(!synth)return;
    function detect(){
      const list=synth.getVoices().filter(v=>v.localService&&/^zh[-_](CN|Hans)/i.test(v.lang));
      choose(list.find(v=>/yaoyao|huihui|瑶瑶|慧慧/i.test(v.name))||list[0]);
    }
    detect();synth.addEventListener("voiceschanged",detect);
    return ()=>synth.removeEventListener("voiceschanged",detect);
  },[]);
  useEffect(()=>{
    if(!on||muted||!line||!voice)return;
    const synth=window.speechSynthesis;
    const phrase=new SpeechSynthesisUtterance(line.slice(0,180));
    phrase.lang=voice.lang;phrase.voice=voice;phrase.pitch=1.12;phrase.rate=.97;phrase.volume=.76;
    phrase.onerror=e=>{if(e.error!=="canceled"&&e.error!=="interrupted"){fail(true);toggle(false)}};
    const hush=()=>{if(document.hidden)synth.cancel()};
    document.addEventListener("visibilitychange",hush);
    synth.speak(phrase);
    return ()=>{phrase.onerror=null;synth.cancel();document.removeEventListener("visibilitychange",hush)};
  },[line,muted,on,voice]);
  if(!voice||muted)return null;
  return <button data-guide-voice="" aria-pressed={on} title="只用本机普通话声音，离开引导时停止"
    onClick={()=>{fail(false);toggle(!on)}}>{on?"关闭朗读":unavailable?"重试朗读":"朗读"}</button>;
}
