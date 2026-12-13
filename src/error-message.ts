export const messageFor = (error: unknown) => {
  const code = error instanceof Error ? error.message : ''
  switch (code) {
    case 'UnsupportedFormat': return 'Поддерживаются только PNG и JPEG.'
    case 'InputBytes': return 'Файл превышает 12 000 000 байт.'
    case 'InputDimensions': return 'Изображение превышает 16 Мп или 8192 px по одной из сторон.'
    case 'OrientationFailed': return 'Не удалось нормализовать ориентацию файла.'
    case 'DecodeFailed': return 'Файл повреждён или не читается.'
    case 'SeriesFull': return 'В серии может быть максимум 10 кадров.'
    case 'UnsupportedVersion': return 'Для открытия черновика нужна совместимая версия приложения «СкринПак».'
    case 'BrokenReferences': return 'Не удалось восстановить исходники черновика.'
    case 'HeadConflict': return 'Сохранённая серия обновилась. Перечитайте черновик.'
    case 'FontUnavailable': return 'Не удалось загрузить шрифт кадра.'
    case 'AssetUnavailable': return 'Не удалось загрузить слой шаблона.'
    case 'TemplateUnavailable': return 'Шаблон пока недоступен.'
    case 'WorkerFailed': return 'Обработка изображения прервалась. Повторите попытку.'
    default: return 'Операцию не удалось завершить. Повторите попытку.'
  }
}
