export function lintProbe(): number {
  try {
    return 1;
  } finally {
    throw new Error('intentional lint probe');
  }
}
