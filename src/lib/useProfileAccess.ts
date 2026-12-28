import { useLayoutEffect, useState } from "react";
import { profileAccess, subscribeProfileAccess } from "./profileAccess";

export function useProfileAccess() {
  const [access, setAccess] = useState(() => profileAccess());
  useLayoutEffect(() => subscribeProfileAccess(access, setAccess), [access]);
  return access;
}
