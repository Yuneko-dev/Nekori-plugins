import type { WebViewPage } from '@nekori/api/plugin';

/** The operation owns this page; Browser only presents the same live document. */
export async function interact(page: WebViewPage, hidden: boolean) {
  await page.evaluate(
    `
    window.templateSession = { token: String(Date.now()), clicks: 0, hiddenWork: false };
    const status = document.querySelector('#content');
    status.textContent = args.hidden
      ? 'Phiên ban đầu ẩn: bạn đã tự mở từ danh sách tab tiện ích. Bấm nút để hoàn tất.'
      : 'Bước 1/2: có thể Back rời Browser rồi tự mở lại tab. Sau đó bấm nút để ẩn trang.';
    status.textContent += ' Mã phiên: ' + window.templateSession.token;
    const button = document.querySelector('button');
    button.textContent = args.hidden ? 'Hoàn tất phiên ẩn' : 'Ẩn trang rồi yêu cầu mở lại';
    button.onclick = () => {
      window.templateSession.clicks++;
      status.textContent = 'Đã nhận lần bấm ' + window.templateSession.clicks + '. Đang chờ plugin…';
      button.disabled = true;
    };
  `,
    { hidden },
  );
  if (!hidden) await page.show();
  await page.waitFor('return window.templateSession.clicks === 1;', null, {
    timeout: 110_000,
  });
  if (!hidden) {
    await page.hide();
    // Work really runs in the retained document while it is hidden.
    await page.evaluate(`
      await new Promise(resolve => setTimeout(resolve, 1200));
      window.templateSession.hiddenWork = true;
      document.querySelector('#content').textContent =
        'Bước 2/2: cùng tài liệu, đã giữ lần bấm trước và chạy Promise khi ẩn. Bấm để trả kết quả về Reader.';
      document.querySelector('#content').textContent += ' Mã phiên: ' + window.templateSession.token;
      const button = document.querySelector('button');
      button.textContent = 'Hoàn tất và về Reader';
      button.disabled = false;
      return null;
    `);
    await page.show();
    await page.waitFor('return window.templateSession.clicks === 2;', null, {
      timeout: 110_000,
    });
  }
  const result = await page.evaluate(`
    return { ...window.templateSession, interacted: window.templateSession.clicks > 0 };
  `);
  await page.hide();
  return result;
}
