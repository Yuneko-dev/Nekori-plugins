import { toggleNote } from './notes';

// Một listener theo tài liệu, hoạt động cả khi cuộn nối thêm chương.
const root = document.documentElement;
if (!root.hasAttribute('data-nekori-template')) {
  root.setAttribute(
    'data-nekori-template',
    'nekoriTemplateStarted' in window ? 'early' : 'normal',
  );
  document.addEventListener('click', toggleNote);
}
