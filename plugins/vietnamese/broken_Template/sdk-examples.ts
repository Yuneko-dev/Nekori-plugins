import { delay, readSourceText, yieldToHost } from '@nekori/api/plugin';

/** Chỉ mô phỏng phản hồi HTTP trong bộ nhớ; không gửi yêu cầu ra ngoài. */
export async function sdkExamples(signal: AbortSignal): Promise<string[]> {
  const started = performance.now();
  // delay/yieldToHost giữ nguyên tín hiệu huỷ, không nuốt AbortError.
  await delay(20, signal);
  await yieldToHost(signal);
  const lines = [
    'delay(20) + yieldToHost: ' +
      Math.round(performance.now() - started) +
      ' ms (thời gian thực tế tuỳ host).',
  ];
  for (const status of [200, 404, 429]) {
    try {
      await readSourceText(new Response('Văn bản mẫu', { status }));
      lines.push('HTTP mẫu ' + status + ': thành công.');
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      lines.push('HTTP mẫu ' + status + ': ' + error.message);
    }
  }
  try {
    await readSourceText(
      new Response('<title>Just a moment...</title>'),
      'https://books.example.invalid/sample.txt',
    );
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    lines.push('HTML challenge mẫu: ' + error.message);
  }
  return lines;
}
