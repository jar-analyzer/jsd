export function enableTreeKeyboard(tree, getRows, focusRow) {
  tree.addEventListener('keydown', (event) => {
    const row = event.target.closest('.row');
    if (!row) return;
    const rows = getRows();
    const index = Number(row.dataset.index);
    const node = rows[index];
    switch (event.key) {
      case 'ArrowDown':
        focusRow(index + 1);
        break;
      case 'ArrowUp':
        focusRow(index - 1);
        break;
      case 'Home':
        focusRow(0);
        break;
      case 'End':
        focusRow(rows.length - 1);
        break;
      case 'ArrowRight':
        if (node.open) focusRow(index + 1);
        else if (row.hasAttribute('aria-expanded')) row.click();
        break;
      case 'ArrowLeft':
        if (node.open) row.click();
        else if (node.parent) focusRow(node.parent.index);
        break;
      default:
        return;
    }
    event.preventDefault();
  });
}
