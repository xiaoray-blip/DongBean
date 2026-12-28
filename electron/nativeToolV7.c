/*
 * DongBean x64 native console program. Generated code may select only
 * predefined operations. Custom functions are bytes for a separate QuickJS
 * runtime. No libc module, loaders or host functions are registered in it.
 * UTF-8 stdin -> stdout. --line removes one transport newline. --json reads
 * {"input":"...", "state":"..."} and returns {"text":"...", "state":"..."}.
 */
#define _WIN32_WINNT 0x0a00
#include <windows.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <io.h>
#include <fcntl.h>
#include "quickjs.h"

#define LIMIT 4000
#define WIRE 50000
typedef struct { uint16_t data[LIMIT]; size_t len; } Text;
typedef struct { const uint16_t *p; size_t len; } Slice;
static Text value, state;
static char wire[WIRE+1];

static int from_utf8(Text *t,const char *s,size_t n){
    if(!n){t->len=0;return 1;}
    int size=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s,(int)n,(LPWSTR)t->data,LIMIT);
    if(size<=0)return 0;
    t->len=(size_t)size;return 1;
}
static int write_utf8(const char *s,size_t n){
    HANDLE handle=GetStdHandle(STD_OUTPUT_HANDLE);
    DWORD flags,written;
    if(GetConsoleMode(handle,&flags)){
        static wchar_t out[WIRE];
        if(!n)return 1;
        int size=MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,s,(int)n,out,WIRE);
        if(size<=0)return 0;
        for(int i=0;i<size;i++){
            wchar_t c=out[i];
            if((c<32&&c!=9&&c!=10&&c!=13)||(c>=127&&c<=159))return 0;
        }
        return WriteConsoleW(handle,out,size,&written,NULL)&&written==(DWORD)size;
    }
    return fwrite(s,1,n,stdout)==n&&fflush(stdout)==0;
}
static int print_value(void){
    if(!value.len)return 1;
    int n=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,(LPCWSTR)value.data,(int)value.len,wire,WIRE,NULL,NULL);
    return n>0&&write_utf8(wire,(size_t)n);
}
static int whitespace(uint16_t c){
    return (c>=9&&c<=13)||c==0x20||c==0xa0||c==0x1680||(c>=0x2000&&c<=0x200a)||
        c==0x2028||c==0x2029||c==0x202f||c==0x205f||c==0x3000||c==0xfeff;
}
static Slice trim(Slice s){
    while(s.len&&whitespace(s.p[0])){s.p++;s.len--;}
    while(s.len&&whitespace(s.p[s.len-1]))s.len--;
    return s;
}
static int compare(const void *one,const void *two){
    const Slice *a=one,*b=two;
    for(size_t i=0;i<a->len&&i<b->len;i++){
        if(a->p[i]!=b->p[i])return (int)a->p[i]-(int)b->p[i];
    }
    return (int)a->len-(int)b->len;
}
enum Op { TRIM, CLEAN, UNIQUE, SORT, REVERSE, COUNT, STORE, APPEND };
static int put(Text *out,Slice s,int line){
    if(out->len+s.len+line>LIMIT)return 0;
    if(line)out->data[out->len++]='\n';
    memcpy(out->data+out->len,s.p,s.len*sizeof(uint16_t));
    out->len+=s.len;return 1;
}
static int native_op(enum Op op){
    Text next={0};
    Slice all={value.data,value.len};
    if(op==TRIM){
        if(!put(&next,trim(all),0))return 0;
    }else if(op==STORE){
        state=value;return 1;
    }else if(op==APPEND){
        next=state;
        if(!put(&next,all,state.len!=0))return 0;
        state=next;
    }else{
        Slice lines[LIMIT+1];
        size_t start=0,n=0;
        for(size_t i=0;i<=value.len;i++){
            if(i<value.len&&value.data[i]!='\n'&&(op!=CLEAN||value.data[i]!='\r'))continue;
            Slice s={value.data+start,i-start};
            if(op==CLEAN&&i+1<value.len&&value.data[i]=='\r'&&value.data[i+1]=='\n')i++;
            start=i+1;
            if(op==CLEAN){s=trim(s);if(!s.len)continue;}
            if(op==UNIQUE){
                size_t j=0;
                while(j<n&&compare(&s,&lines[j]))j++;
                if(j<n)continue;
            }
            lines[n++]=s;
        }
        if(op==COUNT){
            char digits[16];
            int size=snprintf(digits,sizeof digits,"%u",value.len?(unsigned)n:0);
            if(size<1||!from_utf8(&next,digits,(size_t)size))return 0;
        }else{
            if(op==SORT)qsort(lines,n,sizeof(Slice),compare);
            for(size_t i=0;i<n;i++)if(!put(&next,lines[op==REVERSE?n-1-i:i],i!=0))return 0;
        }
    }
    value=next;return 1;
}

static int interrupt(JSRuntime *rt,void *deadline){
    return GetTickCount64()>=*(ULONGLONG*)deadline;
}
static JSContext *new_guest(JSRuntime **rt,ULONGLONG *deadline){
    *rt=JS_NewRuntime();
    if(!*rt)return NULL;
    JS_SetMemoryLimit(*rt,12*1024*1024);
    JS_SetMaxStackSize(*rt,256*1024);
    JS_SetCanBlock(*rt,0);
    *deadline=GetTickCount64()+250;
    JS_SetInterruptHandler(*rt,interrupt,deadline);
    JSContext *ctx=JS_NewContext(*rt);
    if(!ctx)JS_FreeRuntime(*rt);
    return ctx;
}
static int take(JSContext *ctx,JSValue v,Text *out){
    size_t n=0;
    if(!JS_IsString(v))return 0;
    const uint16_t *s=JS_ToCStringLenUTF16(ctx,&n,v);
    if(!s)return 0;
    if(n<=LIMIT){memcpy(out->data,s,n*sizeof(uint16_t));out->len=n;}
    JS_FreeCStringUTF16(ctx,s);return n<=LIMIT;
}
static JSValue text_value(JSContext *ctx,const Text *t){
    return JS_NewStringUTF16(ctx,t->data,t->len);
}
static int input_json(size_t n){
    JSRuntime *rt;ULONGLONG deadline;
    JSContext *ctx=new_guest(&rt,&deadline);
    if(!ctx)return 0;
    JSValue obj=JS_ParseJSON(ctx,wire,n,"input");
    int ok=0;
    if(!JS_IsException(obj)&&JS_IsObject(obj)){
        JSValue a=JS_GetPropertyStr(ctx,obj,"input"),b=JS_GetPropertyStr(ctx,obj,"state");
        ok=take(ctx,a,&value)&&(JS_IsUndefined(b)||take(ctx,b,&state));
        JS_FreeValue(ctx,a);JS_FreeValue(ctx,b);
    }
    JS_FreeValue(ctx,obj);JS_FreeContext(ctx);JS_FreeRuntime(rt);return ok;
}
static int output_json(void){
    JSRuntime *rt;ULONGLONG deadline;
    JSContext *ctx=new_guest(&rt,&deadline);
    if(!ctx)return 0;
    JSValue obj=JS_NewObject(ctx);
    int ok=0;
    if(!JS_IsException(obj)&&JS_SetPropertyStr(ctx,obj,"text",text_value(ctx,&value))>0&&
       JS_SetPropertyStr(ctx,obj,"state",text_value(ctx,&state))>0){
        JSValue result=JS_JSONStringify(ctx,obj,JS_UNDEFINED,JS_UNDEFINED);
        size_t len=0;
        if(JS_IsString(result)){
            const char *s=JS_ToCStringLen(ctx,&len,result);
            if(s){ok=len<=WIRE&&write_utf8(s,len);JS_FreeCString(ctx,s);}
        }
        JS_FreeValue(ctx,result);
    }
    JS_FreeValue(ctx,obj);JS_FreeContext(ctx);JS_FreeRuntime(rt);return ok;
}
enum Guest { UPPER, LOWER, ACCUMULATE, CUSTOM };
static int guest(enum Guest op,const unsigned char *source){
    static const char *programs[]={
        "input.toUpperCase()", "input.toLowerCase()",
        "(()=>{const n=Number(saved)+Number(input);if(!input.trim()||!Number.isFinite(n))throw Error();return String(n)})()",
        "(()=>{'use strict';const f=Function('input','\"use strict\";\\n'+source);"
        "for(const k of ['source','Date','performance','Atomics','SharedArrayBuffer','WeakRef','FinalizationRegistry','eval','Function'])"
        "Object.defineProperty(globalThis,k,{value:undefined,writable:false,configurable:false});"
        "Object.defineProperty(Math,'random',{value:undefined,writable:false,configurable:false});"
        "const v=f(input);if(typeof v!=='string'&&typeof v!=='boolean'&&!Number.isFinite(v))throw Error();return String(v)})()"
    };
    JSRuntime *rt;ULONGLONG deadline;
    JSContext *ctx=new_guest(&rt,&deadline);
    if(!ctx)return 0;
    JSValue global=JS_GetGlobalObject(ctx);
    int ok=0;
    if(JS_SetPropertyStr(ctx,global,"input",text_value(ctx,&value))>0&&
       (op!=CUSTOM||JS_SetPropertyStr(ctx,global,"source",JS_NewString(ctx,(const char*)source))>0)&&
       (op!=ACCUMULATE||JS_SetPropertyStr(ctx,global,"saved",text_value(ctx,&state))>0)){
        JSValue result=JS_Eval(ctx,programs[op],strlen(programs[op]),"step",JS_EVAL_TYPE_GLOBAL|JS_EVAL_FLAG_STRICT);
        ok=take(ctx,result,&value)&&GetTickCount64()<deadline;
        JS_FreeValue(ctx,result);
    }
    JS_FreeValue(ctx,global);JS_FreeContext(ctx);JS_FreeRuntime(rt);
    if(ok&&op==ACCUMULATE)state=value;
    return ok;
}

// Numeric rules are emitted only for the exact, reviewed syntax produced by
// the local synthesizer. All arithmetic and reductions run here in C. The
// runtime's decimal parser and rendering preserve the original number format.
enum Rule { RULE_AFFINE, RULE_SUM, RULE_MEAN, RULE_MINIMUM, RULE_MAXIMUM, RULE_SPAN, RULE_MEDIAN, RULE_PRODUCT, RULE_DELTA, RULE_RATIO, RULE_RELATIVE };
static int less_number(const void *a,const void *b){
    double x=*(const double*)a,y=*(const double*)b;
    return (x>y)-(x<y);
}
static int digit(uint16_t c){return c>='0'&&c<='9';}
static int decimal(Slice s){
    size_t i=0,digits=0;
    if(i<s.len&&(s.p[i]=='+'||s.p[i]=='-'))i++;
    while(i<s.len&&digit(s.p[i])){i++;digits++;}
    if(i<s.len&&s.p[i]=='.'){
        i++;while(i<s.len&&digit(s.p[i])){i++;digits++;}
    }
    if(!digits)return 0;
    if(i<s.len&&(s.p[i]=='e'||s.p[i]=='E')){
        i++;digits=0;
        if(i<s.len&&(s.p[i]=='+'||s.p[i]=='-'))i++;
        while(i<s.len&&digit(s.p[i])){i++;digits++;}
    }
    return digits!=0&&i==s.len;
}
static int numeric(enum Rule rule,uint16_t sep,int digits,int percent,double factor,double offset){
    JSRuntime *rt;ULONGLONG deadline;
    JSContext *ctx=new_guest(&rt,&deadline);
    if(!ctx)return 0;
    double a[256],low=0,high=0,total=0;
    int ok=0;
    size_t n=0,start=0;
    for(size_t i=0;i<=value.len;i++){
        if(i<value.len&&(!sep||value.data[i]!=sep))continue;
        Slice s=trim((Slice){value.data+start,i-start});
        start=i+1;
        if(n>=256||!decimal(s))goto invalid;
        JSValue field=JS_NewStringUTF16(ctx,s.p,s.len);
        if(JS_IsException(field))goto end;
        int rc=JS_ToFloat64(ctx,&a[n],field);
        JS_FreeValue(ctx,field);
        if(rc<0)goto end;
        if(!isfinite(a[n]))goto invalid;
        if(!n||a[n]<low)low=a[n];
        if(!n||a[n]>high)high=a[n];
        total+=a[n++];
    }
    if(rule>=RULE_DELTA&&n!=2)goto invalid;
    switch(rule){
        case RULE_AFFINE:
            for(size_t i=0;i<n;i++){volatile double scaled=a[i]*factor;a[i]=scaled+offset;}
            break;
        case RULE_SUM:a[0]=total;break;
        case RULE_MEAN:a[0]=total/(double)n;break;
        case RULE_MINIMUM:a[0]=low;break;
        case RULE_MAXIMUM:a[0]=high;break;
        case RULE_SPAN:a[0]=high-low;break;
        case RULE_MEDIAN:qsort(a,n,sizeof(double),less_number);a[0]=(a[(n-1)/2]+a[n/2])/2;break;
        case RULE_PRODUCT:for(size_t i=1;i<n;i++)a[0]*=a[i];break;
        case RULE_DELTA:a[0]-=a[1];break;
        case RULE_RATIO:if(!a[1])goto invalid;a[0]/=a[1];break;
        case RULE_RELATIVE:if(!a[0])goto invalid;a[0]=(a[1]-a[0])/a[0];break;
    }
    if(rule!=RULE_AFFINE)n=1;
    if(percent)a[0]*=100;
    value.len=0;
    for(size_t i=0;i<n;i++){
        if(!isfinite(a[i]))goto invalid;
        Text part={0};
        JSValue number=JS_NewFloat64(ctx,a[i]),out;
        if(digits<0)out=JS_ToString(ctx,number);
        else{
            JSAtom fixed=JS_NewAtom(ctx,"toFixed");
            JSValue arg=JS_NewInt32(ctx,digits);
            out=JS_Invoke(ctx,number,fixed,1,&arg);
            JS_FreeAtom(ctx,fixed);JS_FreeValue(ctx,arg);
        }
        int valid=take(ctx,out,&part);
        JS_FreeValue(ctx,out);JS_FreeValue(ctx,number);
        if(!valid||value.len+(i?1:0)+part.len>LIMIT)goto end;
        if(i)value.data[value.len++]=sep;
        if(!put(&value,(Slice){part.data,part.len},0))goto end;
    }
    if(percent){
        if(value.len>=LIMIT)goto end;
        value.data[value.len++]='%';
    }
    ok=1;goto end;
invalid:
    value=(Text){{0x8f93,0x5165,0x65e0,0x6548},4};
    ok=1;
end:
    JS_FreeContext(ctx);JS_FreeRuntime(rt);return ok;
}

/* GENERATED_PROGRAM */

static DWORD WINAPI watchdog(LPVOID ignored){
    Sleep(4000);ExitProcess(4);return 0;
}
static int execute(int argc,char **argv){
    _setmode(_fileno(stdin),_O_BINARY);
    _setmode(_fileno(stdout),_O_BINARY);
    if(argc==2&&!strcmp(argv[1],"--license"))return write_utf8((const char*)notice,sizeof(notice)-1);
    int json=stateful,line=0;
    if(argc==2&&!strcmp(argv[1],"--json"))json=1;
    else if(argc==2&&!strcmp(argv[1],"--line"))line=1;
    else if(argc!=1)return 0;
    size_t n=0;
    DWORD flags;
    HANDLE handle=GetStdHandle(STD_INPUT_HANDLE);
    if(GetConsoleMode(handle,&flags)){
        static WCHAR console[WIRE+1];
        DWORD count;
        if(!ReadConsoleW(handle,console,WIRE,&count,NULL))return 0;
        if(count){
            int bytes=WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,console,(int)count,wire,WIRE,NULL,NULL);
            if(bytes<=0)return 0;
            n=(size_t)bytes;
        }
        line=1;
    }else{
        n=fread(wire,1,sizeof(wire),stdin);
        if(n>WIRE||ferror(stdin)||!feof(stdin))return 0;
    }
    if(line&&n&&wire[n-1]=='\n'){n--;if(n&&wire[n-1]=='\r')n--;}
    wire[n]=0;
    if(n&&MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,wire,(int)n,NULL,0)<=0)return 0;
    HANDLE timer=CreateThread(NULL,0,watchdog,NULL,0,NULL);
    if(!timer)return 0;
    CloseHandle(timer);
    if(json?!input_json(n):!from_utf8(&value,wire,n))return 0;
    if(!stateful&&state.len)return 0;
    if(!run_steps())return 0;
    return json?output_json():print_value();
}
int main(int argc,char **argv){
    SetErrorMode(SEM_FAILCRITICALERRORS|SEM_NOGPFAULTERRORBOX|SEM_NOOPENFILEERRORBOX);
    PROCESS_MITIGATION_CHILD_PROCESS_POLICY child={0};
    PROCESS_MITIGATION_DYNAMIC_CODE_POLICY dynamic={0};
    child.NoChildProcessCreation=1;
    dynamic.ProhibitDynamicCode=1;
    if(!SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32)||
       !SetProcessMitigationPolicy(ProcessChildProcessPolicy,&child,sizeof(child))||
       !SetProcessMitigationPolicy(ProcessDynamicCodePolicy,&dynamic,sizeof(dynamic)))return 3;
    if(execute(argc,argv))return 0;
    fputs("Invalid input or isolated calculation failed.\n",stderr);return 2;
}
