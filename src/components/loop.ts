import { useEffect, useRef } from 'react';

type Task = (now: number) => void;

const tasks = new Set<Task>();
let frame = 0;

function tick(now: number) {
  tasks.forEach((task) => task(now));
  frame = tasks.size ? requestAnimationFrame(tick) : 0;
}

/** Um único requestAnimationFrame partilhado por tudo o que mostra valores ao vivo. */
export function useFrame(task: Task) {
  const ref = useRef(task);
  useEffect(() => {
    ref.current = task;
  });
  useEffect(() => {
    const run: Task = (now) => ref.current(now);
    tasks.add(run);
    frame ||= requestAnimationFrame(tick);
    return () => {
      tasks.delete(run);
    };
  }, []);
}
