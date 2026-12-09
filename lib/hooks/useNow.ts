"use client";

import { useSyncExternalStore } from "react";

// One shared 250 ms clock for every countdown on the page. Returns 0 on the server and
// on the first client render, so prerendered HTML never contains a time-dependent value.
const subscribers = new Set<() => void>();
let current = 0;
let interval: ReturnType<typeof setInterval> | null = null;

function subscribe(callback: () => void): () => void {
  subscribers.add(callback);
  if (subscribers.size === 1) {
    current = Date.now();
    interval = setInterval(() => {
      current = Date.now();
      subscribers.forEach((fn) => fn());
    }, 250);
  }
  return () => {
    subscribers.delete(callback);
    if (subscribers.size === 0 && interval) {
      clearInterval(interval);
      interval = null;
    }
  };
}

const getSnapshot = () => current;
const getServerSnapshot = () => 0;

export function useNow(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
