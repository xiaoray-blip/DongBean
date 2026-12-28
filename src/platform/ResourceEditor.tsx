import { lazy, Suspense, useState } from "react";
import type { Station } from "../space/insideApps";
import type { DeskProps } from "./serviceDesk/contracts";

const Desk = lazy(() => import("./ServiceDesk"));
const Sketch = lazy(() => import("./SketchRoom").then(m => ({ default: m.SketchRoom })));

type Props = {
  station: Exclude<Station, "todo">;
  exitRef: NonNullable<DeskProps["exitRef"]>;
  onClose: () => void;
};

// The parent dialog delegates Back and Escape to the same unsaved-work guard
// as the editor. Nested tools never create another resource bar.
export function ResourceEditor({ station, exitRef, onClose }: Props) {
  const [files] = useState<File[]>([]);
  const child = { files, exitRef, onClose };
  return <Suspense fallback={<p role="status">正在准备工具…</p>}>
    {station === "board"
      ? <Sketch {...child} />
      : <Desk {...child} embedded mode={station === "library" ? "study" : "compare"}
          onNavigate={() => {}} onOutcome={() => {}} />}
  </Suspense>;
}
