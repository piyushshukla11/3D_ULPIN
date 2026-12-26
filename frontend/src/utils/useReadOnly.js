import { useEffect, useState } from 'react';
import { getServer } from '../mock/api.js';

export const READ_ONLY_NOTE = 'This server is read-only. You can look around and calculate, but nothing is stored.';

/** True once the server has said that it stores nothing. A server that does not answer counts as false; its error is shown where it is used. */
export function useReadOnly() {
  const [readOnly, setReadOnly] = useState(false);
  useEffect(() => {
    let live = true;
    getServer().then(s => live && setReadOnly(s.read_only === true)).catch(() => {});
    return () => { live = false; };
  }, []);
  return readOnly;
}
