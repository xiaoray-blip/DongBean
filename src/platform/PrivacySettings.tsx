import {lazy,Suspense} from "react";

const Settings = lazy(() => import("../components/WorkspaceSettings"));

export function PrivacySettings({close}:{close:()=>void}) {
  return <Suspense fallback={<div role="status" className="db-load">
    正在打开隐私设置…<button onClick={close}>返回</button>
  </div>}>
    <Settings onClose={close}/>
  </Suspense>;
}
