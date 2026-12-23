import { useCallback, useEffect, useState } from "react";

/** Load something when the screen opens. `load` must be stable (a module function or useCallback). */
export function useLoad<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setState({});
    load().then((data) => current && setState({ data }), (e: Error) => current && setState({ error: e.message }));
    return () => { current = false; };
  }, [load, attempt]);
  return { ...state, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
