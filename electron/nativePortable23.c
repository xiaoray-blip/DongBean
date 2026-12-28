/* Shared runtime for single-file personal applications. This C file is
   compiled by the release builder only. A portable app consists of the
   unchanged, pinned host, a bounded data record and a 16-byte footer.
   Nothing from the record is interpreted as native code. Custom functions
   run through the same restricted guest() as in developer builds. */
#define DB_CAPACITY 131072
typedef struct {
    unsigned char op,mode,kind,percent;
    int places;
    uint16_t separator;
    double factor,offset;
    unsigned char script[12801];
} DbOp;
static DbOp ops[8];
static unsigned char stateful,op_count,record[DB_CAPACITY];
static size_t remaining,cursor;
static int copy_data(void *to,size_t bytes){
    if(bytes>remaining)return 0;
    memcpy(to,record+cursor,bytes);cursor+=bytes;remaining-=bytes;return 1;
}
static int get_byte(unsigned char *to,unsigned max){
    return copy_data(to,1)&&*to<=max;
}
static int get_number(double *to){return copy_data(to,sizeof(double))&&isfinite(*to);}
static int get_operation(DbOp *s){
    if(!get_byte(&s->op,3))return 0;
    switch(s->op){
        case 0:return get_byte(&s->kind,APPEND);
        case 1:return get_byte(&s->kind,ACCUMULATE);
        case 2:{
            uint16_t size;
            if(!copy_data(&size,2)||!size||size>=sizeof(s->script)||!copy_data(s->script,size)||
               memchr(s->script,0,size)||MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,(const char*)s->script,size,NULL,0)<=0)return 0;
            s->script[size]=0;
            return 1;
        }
        case 3:{
            unsigned char precision;
            if(!get_byte(&s->kind,RULE_RELATIVE)||!copy_data(&s->separator,2)||
               !get_byte(&precision,7)||!get_byte(&s->percent,1)||
               !get_number(&s->factor)||!get_number(&s->offset))return 0;
            s->places=(int)precision-1;
            return 1;
        }
    }
    return 0;
}
static int run_steps(void){
    for(unsigned i=0;i<op_count;i++){
        const DbOp *s=ops+i;
        int ok=0;
        switch(s->op){
            case 0:ok=native_op((enum Op)s->kind);break;
            case 1:ok=guest((enum Guest)s->kind,NULL);break;
            case 2:ok=guest(CUSTOM,s->script);break;
            case 3:ok=numeric((enum Rule)s->kind,s->separator,s->places,s->percent,s->factor,s->offset);break;
        }
        if(!ok)return 0;
    }
    return 1;
}
#ifdef DB_GUI
/* GUI_LAYOUT_TYPE */
static unsigned char FIELD_COUNT,GUI_AUTO,GUI_THEME,GUI_LAYOUT;
static uint16_t GUI_SEP;
static GuiField form[8];
static WCHAR gui_title[57],gui_description[113],gui_action[15],gui_result[29];
static WCHAR labels[8][29],defaults[8][2049],options[8][24][65];
static int read_wide(WCHAR *to,size_t cap,int allow_empty){
    uint16_t n;
    if(!copy_data(&n,2)||n>=cap||(!allow_empty&&!n)||!copy_data(to,n*sizeof(WCHAR)))return 0;
    to[n]=0;
    return wcslen(to)==n&&(!n||WideCharToMultiByte(CP_UTF8,WC_ERR_INVALID_CHARS,to,n,NULL,0,NULL,NULL)>0);
}
#define GET_WIDE(dest,empty) read_wide(dest,sizeof(dest)/sizeof(WCHAR),empty)
static int read_form(void){
    if(!get_byte(&FIELD_COUNT,8)||!FIELD_COUNT||!get_byte(&GUI_THEME,3)||!get_byte(&GUI_LAYOUT,2)||
       !get_byte(&GUI_AUTO,1)||(stateful&&GUI_AUTO)||!copy_data(&GUI_SEP,2)||!GUI_SEP||
       !GET_WIDE(gui_title,0)||!GET_WIDE(gui_description,1)||!GET_WIDE(gui_action,0)||!GET_WIDE(gui_result,0))return 0;
    for(int i=0;i<FIELD_COUNT;i++){
        GuiField *f=form+i;
        unsigned char kind,required,low,high,count;
        if(!GET_WIDE(labels[i],0)||!GET_WIDE(defaults[i],1)||!get_byte(&kind,F_CHECK)||
           !get_byte(&required,1)||!get_byte(&low,1)||!get_byte(&high,1)||!get_number(&f->low)||
           !get_number(&f->high)||!get_byte(&count,24)||((kind==F_CHOICE)!=(count>0))||
           ((low||high)&&kind!=F_NUMBER)||(low&&high&&f->low>f->high))return 0;
        f->label=labels[i];f->initial=defaults[i];f->kind=kind;f->required=required;
        f->hasMin=low;f->hasMax=high;f->count=count;
        for(int j=0;j<count;j++){
            if(!GET_WIDE(options[i][j],0))return 0;
            f->choices[j]=options[i][j];
        }
    }
    return 1;
}
#endif
/* The only file opened by this loader is its own image. The footer CRC
   detects accidental truncation or corruption. Trust is established before
   launch by the engine's host pin and approved SHA-256, not by this CRC. */
static int load_program(void){
    static WCHAR self[32768];
    DWORD len=GetModuleFileNameW(NULL,self,32768),got;
    if(!len||len>=32768)return 0;
    HANDLE h=CreateFileW(self,GENERIC_READ,FILE_SHARE_READ,NULL,OPEN_EXISTING,FILE_FLAG_OPEN_REPARSE_POINT,NULL);
    if(h==INVALID_HANDLE_VALUE)return 0;
    int ok=0;
    LARGE_INTEGER off,total;
    uint32_t trailer[4];
    off.QuadPart=-16;
    if(!GetFileSizeEx(h,&total)||total.QuadPart>5*1024*1024||!SetFilePointerEx(h,off,NULL,FILE_END)||
       !ReadFile(h,trailer,16,&got,NULL)||got!=16||memcmp(trailer,"DB23",4)!=0||
       !trailer[2]||trailer[2]>DB_CAPACITY||!trailer[1]||
       (LONGLONG)trailer[1]+trailer[2]+16!=total.QuadPart)goto done;
    off.QuadPart=trailer[1];remaining=trailer[2];
    if(!SetFilePointerEx(h,off,NULL,FILE_BEGIN)||!ReadFile(h,record,(DWORD)remaining,&got,NULL)||got!=remaining)goto done;
    uint32_t crc=0xffffffff;
    for(size_t i=0;i<remaining;i++){
        crc^=record[i];
        for(int j=0;j<8;j++)crc=(crc>>1)^((crc&1)?0xedb88320u:0);
    }
    if((~crc)!=trailer[3]||!get_byte(&stateful,1)||!get_byte(&op_count,8)||!op_count)goto done;
    for(int i=0;i<op_count;i++)if(!get_operation(ops+i))goto done;
#ifdef DB_GUI
    if(!read_form())goto done;
#endif
    ok=remaining==0;
done:
    CloseHandle(h);return ok;
}
