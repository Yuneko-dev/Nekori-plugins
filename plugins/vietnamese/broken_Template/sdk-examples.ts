import {
  assertNoChallenge,
  checkResponse,
  delay,
  isPluginError,
  PluginError,
  yieldToHost,
} from '@nekori/api/plugin';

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
      checkResponse(new Response('Văn bản mẫu', { status }), {
        notFoundCode: PluginError.ChapterNotFound,
      });
      lines.push('HTTP mẫu ' + status + ': thành công.');
    } catch (error) {
      if (!isPluginError(error)) throw error;
      lines.push('HTTP mẫu ' + error.status + ': ' + error.code);
    }
  }
  try {
    assertNoChallenge('<title>Just a moment...</title>');
  } catch (error) {
    if (!isPluginError(error)) throw error;
    lines.push('HTML challenge mẫu: ' + error.code);
  }
  return lines;
}
