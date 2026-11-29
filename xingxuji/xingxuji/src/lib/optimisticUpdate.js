export function optimisticUpdate(target, value) {
  const previous = target.value
  target.value = value
  const applied = target.value
  return () => { if (target.value === applied) target.value = previous }
}
