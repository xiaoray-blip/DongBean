/* Native application surface. Field definitions are data. No user-supplied
   paths, control classes, callbacks, URLs or command lines are accepted. */
enum { F_TEXT, F_MULTI, F_NUMBER, F_CHOICE, F_CHECK };
typedef struct {
    const WCHAR *label,*initial;
    int kind,required,hasMin,hasMax;
    double low,high;
    int count;
    const WCHAR *choices[24];
} GuiField;
/* GENERATED_FORM */

static int equal_slice(Slice input,const WCHAR *s){
    return input.len==wcslen(s)&&!memcmp(input.p,s,input.len*sizeof(WCHAR));
}
static int pack_field(int index,const Text *raw){
    const GuiField *spec=form+index;
    Text normalized={0};
    for(size_t j=0;j<raw->len;j++){
        uint16_t c=raw->data[j];
        if(c=='\r'){
            if(j+1<raw->len&&raw->data[j+1]=='\n')j++;
            c='\n';
        }
        if((c=='\n'&&spec->kind!=F_MULTI)||!c||(FIELD_COUNT>1&&c==GUI_SEP))return 0;
        normalized.data[normalized.len++]=c;
    }
    Slice s={normalized.data,normalized.len};
    if(spec->required&&!trim(s).len)return 0;
    if(spec->kind==F_NUMBER){
        s=trim(s);
        if(s.len){
            if(!decimal(s))return 0;
            WCHAR buf[LIMIT+1],*end;
            memcpy(buf,s.p,s.len*sizeof(WCHAR));buf[s.len]=0;
            double v=wcstod(buf,&end);
            if(end!=buf+s.len||!isfinite(v)||(spec->hasMin&&v<spec->low)||(spec->hasMax&&v>spec->high))return 0;
        }
    }
    if(spec->kind==F_CHECK&&!equal_slice(s,L"0")&&!equal_slice(s,L"1"))return 0;
    if(spec->kind==F_CHOICE){
        int k=0;
        while(k<spec->count&&!equal_slice(s,spec->choices[k]))k++;
        if(k==spec->count)return 0;
    }
    if(index){
        if(value.len>=LIMIT)return 0;
        value.data[value.len++]=GUI_SEP;
    }
    return put(&value,s,0);
}
// Command-line parity check for multivalue input. No control handles are used.
static int gui_stdin(void){
    _setmode(_fileno(stdin),_O_BINARY);_setmode(_fileno(stdout),_O_BINARY);
    size_t n=fread(wire,1,sizeof(wire),stdin);
    if(n>WIRE||ferror(stdin)||!feof(stdin)||!n||MultiByteToWideChar(CP_UTF8,MB_ERR_INVALID_CHARS,wire,(int)n,NULL,0)<=0)return 0;
    wire[n]=0;
    HANDLE timer=CreateThread(NULL,0,watchdog,NULL,0,NULL);
    if(!timer)return 0;
    CloseHandle(timer);
    JSRuntime *rt;ULONGLONG deadline;
    JSContext *ctx=new_guest(&rt,&deadline);
    if(!ctx)return 0;
    JSValue obj=JS_ParseJSON(ctx,wire,n,"form");
    int ok=0;
    if(JS_IsObject(obj)){
        JSValue a=JS_GetPropertyStr(ctx,obj,"fields"),b=JS_GetPropertyStr(ctx,obj,"state");
        if(JS_IsArray(a)&&(JS_IsUndefined(b)||take(ctx,b,&state))&&(stateful||!state.len)){
            JSValue count=JS_GetPropertyStr(ctx,a,"length");
            int length=0;
            ok=JS_ToInt32(ctx,&length,count)==0&&length==FIELD_COUNT;
            JS_FreeValue(ctx,count);
            for(int i=0;i<FIELD_COUNT&&ok;i++){
                JSValue v=JS_GetPropertyUint32(ctx,a,i);
                Text item={0};
                ok=take(ctx,v,&item)&&pack_field(i,&item);
                JS_FreeValue(ctx,v);
            }
        }
        JS_FreeValue(ctx,a);JS_FreeValue(ctx,b);
    }
    JS_FreeValue(ctx,obj);JS_FreeContext(ctx);JS_FreeRuntime(rt);
    return ok&&run_steps()&&output_json();
}

static HWND inputs[FIELD_COUNT],captions[FIELD_COUNT],heading,caption,submit,restore,select_result;
static HWND output,output_label,history_view,history_label,clear_history,message;
static HFONT regular,bold,display;
static HBRUSH paper,field_brush,read_brush;
static COLORREF accent;
static int scaling=96,paused=1,invalid=0,scrollPos=0,extent;
static int px(int n){return MulDiv(n,scaling,96);}
static int larger(int a,int b){return a>b?a:b;}
static int smaller(int a,int b){return a<b?a:b;}
static void set_message(int error,const WCHAR *s){
    invalid=error;SetWindowTextW(message,s);InvalidateRect(message,NULL,TRUE);
}
static int show_text(HWND handle,Text *text){
    WCHAR converted[LIMIT*2+1];
    int n=0;
    for(size_t i=0;i<text->len;i++){
        WCHAR ch=text->data[i];
        if(!ch)return 0;
        if(ch=='\n'&&(!i||text->data[i-1]!='\r'))converted[n++]='\r';
        converted[n++]=ch;
    }
    converted[n]=0;
    return SetWindowTextW(handle,converted);
}
static int read_input(int i){
    const GuiField *f=form+i;
    Text item={0};
    HWND handle=inputs[i];
    if(f->kind==F_CHECK){
        item.data[0]=SendMessageW(handle,BM_GETCHECK,0,0)==BST_CHECKED?'1':'0';
        item.len=1;
    }else{
        WCHAR buf[2*LIMIT+2];
        int n=GetWindowTextLengthW(handle);
        if(n<0||n>2*LIMIT||GetWindowTextW(handle,buf,2*LIMIT+2)!=n)return 0;
        for(int j=0;j<n;j++){
            if(buf[j]=='\r'&&j+1<n&&buf[j+1]=='\n')j++;
            if(item.len==LIMIT)return 0;
            item.data[item.len++]=buf[j];
        }
    }
    return pack_field(i,&item);
}
static DWORD WINAPI bound_click(void *event){
    if(WaitForSingleObject((HANDLE)event,4000)!=WAIT_OBJECT_0)ExitProcess(4);
    return 0;
}
static int calculate(void){
    HANDLE event=CreateEventW(NULL,TRUE,FALSE,NULL);
    if(!event)return 0;
    HANDLE watchdog_thread=CreateThread(NULL,0,bound_click,event,0,NULL);
    if(!watchdog_thread){CloseHandle(event);return 0;}
    int ok=run_steps();
    SetEvent(event);WaitForSingleObject(watchdog_thread,INFINITE);
    CloseHandle(watchdog_thread);CloseHandle(event);return ok;
}
static void evaluate_form(HWND window){
    if(paused)return;
    KillTimer(window,1);
    value.len=0;
    SetWindowTextW(output,L"");
    for(int i=0;i<FIELD_COUNT;i++){
        if(!read_input(i)){
            WCHAR msg[160];
            swprintf_s(msg,160,L"请检查「%s」的内容、范围和分隔符。",form[i].label);
            set_message(1,msg);return;
        }
    }
    Text previous=state;
    if(!calculate()||!show_text(output,&value)||(stateful&&!show_text(history_view,&state))){
        state=previous;SetWindowTextW(output,L"");set_message(1,L"计算未完成，已保留上一次记录。");return;
    }
    set_message(0,stateful?L"本次记录已更新，关闭窗口后清除。":L"结果已更新");
}
static void reset_fields(HWND window){
    KillTimer(window,1);paused=1;
    for(int i=0;i<FIELD_COUNT;i++){
        const GuiField *f=form+i;
        if(f->kind==F_CHOICE){
            for(int k=0;k<f->count;k++)if(!wcscmp(f->initial,f->choices[k]))SendMessageW(inputs[i],CB_SETCURSEL,k,0);
        }else if(f->kind==F_CHECK)SendMessageW(inputs[i],BM_SETCHECK,f->initial[0]=='1'?BST_CHECKED:BST_UNCHECKED,0);
        else SetWindowTextW(inputs[i],f->initial);
    }
    SetWindowTextW(output,L"");set_message(0,stateful?L"记录仅在当前窗口保留":L"");
    paused=0;
    if(GUI_AUTO)SetTimer(window,1,350,NULL);
}
static HWND add(HWND w,const WCHAR *kind,const WCHAR *name,DWORD style,int id,HFONT font){
    HWND c=CreateWindowExW(!wcscmp(kind,L"EDIT")?WS_EX_CLIENTEDGE:0,kind,name,style|WS_CHILD|WS_VISIBLE,
        0,0,10,10,w,(HMENU)(INT_PTR)id,GetModuleHandleW(NULL),NULL);
    if(!c)ExitProcess(5);
    SendMessageW(c,WM_SETFONT,(WPARAM)font,FALSE);
    if(!wcscmp(kind,L"EDIT")){
        SendMessageW(c,EM_SETLIMITTEXT,2*LIMIT,0);
        SendMessageW(c,EM_SETMARGINS,EC_LEFTMARGIN|EC_RIGHTMARGIN,MAKELONG(px(7),px(7)));
    }
    return c;
}
static HWND label(HWND w,const WCHAR *name,HFONT font){
    return add(w,L"STATIC",name,SS_LEFT|SS_NOPREFIX|SS_ENDELLIPSIS,-1,font);
}
static void controls(HWND w){
    heading=label(w,gui_title,display);caption=label(w,gui_description,regular);
    for(int i=0;i<FIELD_COUNT;i++){
        const GuiField *f=form+i;
        WCHAR title[160];
        if(f->kind==F_NUMBER&&(f->hasMin||f->hasMax)){
            WCHAR low[40]=L"",high[40]=L"";
            if(f->hasMin)swprintf_s(low,40,L" ≥ %.10g",f->low);
            if(f->hasMax)swprintf_s(high,40,L" ≤ %.10g",f->high);
            swprintf_s(title,160,L"%s  %s%s",f->label,low,high);
        }else swprintf_s(title,160,L"%s",f->label);
        captions[i]=label(w,f->kind==F_CHECK?L"":title,bold);
        if(f->kind==F_CHECK)inputs[i]=add(w,L"BUTTON",f->label,WS_TABSTOP|BS_AUTOCHECKBOX,1000+i,regular);
        else if(f->kind==F_CHOICE){
            inputs[i]=add(w,L"COMBOBOX",L"",WS_TABSTOP|WS_VSCROLL|CBS_DROPDOWNLIST|CBS_HASSTRINGS,1000+i,regular);
            for(int k=0;k<f->count;k++)SendMessageW(inputs[i],CB_ADDSTRING,0,(LPARAM)f->choices[k]);
        }else inputs[i]=add(w,L"EDIT",L"",WS_TABSTOP|(f->kind==F_MULTI?
            ES_MULTILINE|WS_VSCROLL|ES_AUTOVSCROLL|ES_WANTRETURN:ES_AUTOHSCROLL),1000+i,regular);
    }
    submit=add(w,L"BUTTON",gui_action,WS_TABSTOP|BS_DEFPUSHBUTTON,1200,bold);
    restore=add(w,L"BUTTON",L"还原输入",WS_TABSTOP|BS_PUSHBUTTON,1201,regular);
    message=label(w,L"",regular);
    output_label=label(w,gui_result,bold);
    const DWORD read=WS_TABSTOP|ES_MULTILINE|ES_READONLY|ES_AUTOVSCROLL|WS_VSCROLL;
    output=add(w,L"EDIT",L"",read,1300,regular);
    select_result=add(w,L"BUTTON",L"选中结果",WS_TABSTOP|BS_PUSHBUTTON,1202,regular);
    if(stateful){
        history_label=label(w,L"本次记录",bold);
        history_view=add(w,L"EDIT",L"",read,1301,regular);
        clear_history=add(w,L"BUTTON",L"重置记录",WS_TABSTOP|BS_PUSHBUTTON,1203,regular);
    }
    reset_fields(w);
}
static void place(HWND c,int x,int y,int width,int height){
    MoveWindow(c,x,y-scrollPos,width,height,TRUE);
}
static int layout(HWND w,int width,int height){
    int pad=px(24),gap=px(16),content=width-pad*2,split=GUI_LAYOUT==2&&width>=px(660);
    int left=split?(content-gap)/2:content,cols=GUI_LAYOUT==1&&width>=px(550)?2:1;
    int top=px(20);
    place(heading,pad,top,content,px(37));top+=px(40);
    place(caption,pad,top,content,gui_description[0]?px(38):0);
    top+=gui_description[0]?px(45):px(10);
    int y=top;
    int column=(left-gap*(cols-1))/cols;
    for(int row=0;row<FIELD_COUNT;row+=cols){
        int rowHeight=0;
        for(int c=0;c<cols&&row+c<FIELD_COUNT;c++){
            int i=row+c,x=pad+c*(column+gap);
            int h=px(form[i].kind==F_MULTI?112:32);
            place(captions[i],x,y,column,px(22));
            place(inputs[i],x,y+px(24),column,form[i].kind==F_CHOICE?px(210):h);
            rowHeight=larger(rowHeight,h+px(38));
        }
        y+=rowHeight;
    }
    int mainWidth=smaller(px(172),left-px(120));
    place(submit,pad,y,mainWidth,px(36));place(restore,pad+mainWidth+px(10),y,px(106),px(36));
    place(message,pad,y+px(43),left,px(40));
    int inputBottom=y+px(90);
    int rx=split?pad+left+gap:pad,rw=split?content-left-gap:content;
    y=split?top:inputBottom;
    int outHeight=larger(px(94),height-y-px(66)-(stateful?px(122):0));
    place(output_label,rx,y+px(4),rw-px(106),px(24));
    place(select_result,rx+rw-px(96),y,px(96),px(27));
    place(output,rx,y+px(34),rw,outHeight);
    y+=px(34)+outHeight;
    if(stateful){
        place(history_label,rx,y+px(20),rw-px(106),px(22));
        place(clear_history,rx+rw-px(96),y+px(14),px(96),px(27));
        place(history_view,rx,y+px(48),rw,px(74));y+=px(122);
    }
    return larger(inputBottom,y)+pad;
}
static void arrange(HWND w){
    if(!heading)return;
    RECT r;GetClientRect(w,&r);
    if(!r.right||!r.bottom)return;
    int h=layout(w,r.right,r.bottom);
    extent=larger(0,h-r.bottom);
    if(scrollPos>extent){scrollPos=extent;layout(w,r.right,r.bottom);}
    SCROLLINFO info={sizeof(SCROLLINFO),SIF_RANGE|SIF_PAGE|SIF_POS,0,h-1,(UINT)r.bottom,scrollPos};
    SetScrollInfo(w,SB_VERT,&info,TRUE);InvalidateRect(w,NULL,TRUE);
}
static void scroll_by(HWND w,int offset){
    scrollPos=smaller(extent,larger(0,scrollPos+offset));arrange(w);
}
static LRESULT CALLBACK on_message(HWND w,UINT m,WPARAM a,LPARAM b){
    int id=LOWORD(a),change=HIWORD(a);
    switch(m){
    case WM_CREATE:controls(w);return 0;
    case WM_GETMINMAXINFO:{
        MINMAXINFO *limits=(MINMAXINFO*)b;
        limits->ptMinTrackSize.x=px(420);limits->ptMinTrackSize.y=px(360);return 0;}
    case WM_SIZE:if(a!=SIZE_MINIMIZED)arrange(w);return 0;
    case WM_VSCROLL:
        if(id==SB_THUMBTRACK||id==SB_THUMBPOSITION)scroll_by(w,HIWORD(a)-scrollPos);
        else if(id==SB_LINEUP||id==SB_LINEDOWN)scroll_by(w,id==SB_LINEUP?-px(36):px(36));
        else if(id==SB_PAGEUP||id==SB_PAGEDOWN)scroll_by(w,id==SB_PAGEUP?-px(240):px(240));
        return 0;
    case WM_MOUSEWHEEL:scroll_by(w,-GET_WHEEL_DELTA_WPARAM(a)*px(40)/WHEEL_DELTA);return 0;
    case WM_COMMAND:
        if(paused)return 0;
        if(id==1200||id==IDOK)evaluate_form(w);
        else if(id==1201)reset_fields(w);
        else if(id==1202){SetFocus(output);SendMessageW(output,EM_SETSEL,0,-1);}
        else if(id==1203&&stateful){
            state=(Text){0};SetWindowTextW(history_view,L"");SetWindowTextW(output,L"");
            set_message(0,L"记录已重置");
        }else if(id>=1000&&id<1000+FIELD_COUNT&&(change==EN_CHANGE||change==CBN_SELCHANGE||
            (form[id-1000].kind==F_CHECK&&change==BN_CLICKED))){
            SetWindowTextW(output,L"");set_message(0,L"");
            if(GUI_AUTO)SetTimer(w,1,350,NULL);
        }
        return 0;
    case WM_TIMER:if(a==1)evaluate_form(w);return 0;
    case WM_CTLCOLOREDIT:SetBkColor((HDC)a,RGB(255,255,255));return (LRESULT)field_brush;
    case WM_CTLCOLORSTATIC:{
        HWND h=(HWND)b;
        if(h==output||h==history_view){
            SetTextColor((HDC)a,RGB(24,35,48));SetBkColor((HDC)a,RGB(247,249,251));return (LRESULT)read_brush;
        }
        SetBkMode((HDC)a,TRANSPARENT);
        SetTextColor((HDC)a,h==heading||h==output_label?accent:h==message&&invalid?RGB(162,39,36):
            h==caption||h==message?RGB(76,94,111):RGB(23,33,54));
        return (LRESULT)paper;}
    case WM_DESTROY:KillTimer(w,1);PostQuitMessage(0);return 0;
    }
    return DefWindowProcW(w,m,a,b);
}
static HFONT make_font(int h,int weight){
    return CreateFontW(-px(h),0,0,0,weight,FALSE,FALSE,FALSE,DEFAULT_CHARSET,OUT_DEFAULT_PRECIS,
        CLIP_DEFAULT_PRECIS,CLEARTYPE_QUALITY,DEFAULT_PITCH,L"Microsoft YaHei UI");
}
static int gui_main(void){
    static const COLORREF colors[]={RGB(38,49,68),RGB(32,72,151),RGB(16,100,82),RGB(144,43,87)};
    static const COLORREF papers[]={RGB(250,249,246),RGB(240,245,253),RGB(239,249,244),RGB(252,242,247)};
    SetProcessDPIAware();
    HDC dc=GetDC(NULL);if(dc){scaling=GetDeviceCaps(dc,LOGPIXELSY);ReleaseDC(NULL,dc);}
    accent=colors[GUI_THEME];paper=CreateSolidBrush(papers[GUI_THEME]);
    field_brush=CreateSolidBrush(RGB(255,255,255));read_brush=CreateSolidBrush(RGB(247,249,251));
    regular=make_font(15,FW_NORMAL);bold=make_font(15,FW_SEMIBOLD);display=make_font(24,FW_SEMIBOLD);
    HINSTANCE instance=GetModuleHandleW(NULL);
    WNDCLASSW cls={0};cls.lpfnWndProc=on_message;cls.hInstance=instance;
    cls.lpszClassName=L"DongBeanNativePanelV8";cls.hbrBackground=paper;
    cls.hCursor=LoadCursorW(NULL,MAKEINTRESOURCEW(32512));
    if(!RegisterClassW(&cls))return 5;
    RECT screen={0};if(!SystemParametersInfoW(SPI_GETWORKAREA,0,&screen,0))return 5;
    int width=smaller(px(GUI_LAYOUT==2?900:GUI_LAYOUT==1?780:620),screen.right-screen.left);
    int rows=GUI_LAYOUT==1?(FIELD_COUNT+1)/2:FIELD_COUNT;
    int height=smaller(px(larger(505,(GUI_LAYOUT==2?270:422)+70*rows+(stateful?122:0))),screen.bottom-screen.top);
    HWND window=CreateWindowExW(WS_EX_CONTROLPARENT,cls.lpszClassName,gui_title,
        WS_OVERLAPPEDWINDOW|WS_VSCROLL|WS_CLIPCHILDREN,
        screen.left+(screen.right-screen.left-width)/2,screen.top+(screen.bottom-screen.top-height)/2,
        width,height,NULL,NULL,instance,NULL);
    if(!window)return 5;
    ShowWindow(window,SW_SHOWNORMAL);UpdateWindow(window);SetFocus(inputs[0]);
    MSG msg;int rc;
    while((rc=GetMessageW(&msg,NULL,0,0))>0){
        if(msg.message==WM_KEYDOWN&&(msg.wParam==VK_F5||(msg.wParam==VK_RETURN&&(GetKeyState(VK_CONTROL)&0x8000)))){
            evaluate_form(window);continue;
        }
        if(!IsDialogMessageW(window,&msg)){TranslateMessage(&msg);DispatchMessageW(&msg);}
    }
    DeleteObject(regular);DeleteObject(bold);DeleteObject(display);
    DeleteObject(field_brush);DeleteObject(read_brush);DeleteObject(paper);
    return rc<0?5:0;
}
