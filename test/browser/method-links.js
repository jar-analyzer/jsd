const $ = (selector) => document.querySelector(selector);

export async function checkMethodLinks(test, check, workspace) {
  await test('method jumps preserve source text and target the exact owner and overload', async () => {
    const links = [...document.querySelectorAll('#code .method-link')];
    check(links.map((link) => link.textContent).join(' ') === 'link link answer', 'declarations');
    check($('#code .src').textContent === workspace.current.source, 'source text changed');
    const gutter = $('#code .ln');
    const height = parseFloat(getComputedStyle(gutter).lineHeight);
    links.forEach((link, i) => {
      const prefix = workspace.current.source.slice(0, workspace.current.methodLocations[i].offset);
      const row = prefix.split('\n').length - 1;
      const y = link.getBoundingClientRect().top - gutter.getBoundingClientRect().top;
      check(Math.abs(y - row * height) <= 1, 'link shifts line-number alignment');
    });
    for (const [index, file, descriptor, opcode] of [
      [1, 'Outer.class', '(I)I', 'iload_0'],
      [0, 'Outer.class', '()Ljava/lang/Class;', 'ldc'],
      [2, 'Outer$Inner.class', '()I', 'bipush'],
    ]) {
      links[index].click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      check($('#bytecodeFile').value === file, 'wrong class');
      check(
        $('#bytecodeContent > select').selectedOptions[0].text.endsWith(descriptor),
        'wrong overload',
      );
      check($('#bytecodeContent').textContent.includes(opcode), 'wrong instructions');
      $('#bytecodeContent .jump-source').click();
      check(
        $('#bytecode').hidden && document.activeElement === links[index],
        'wrong source location',
      );
    }
    links[0].click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const select = $('#bytecodeContent > select');
    select.selectedIndex = 2;
    select.dispatchEvent(new Event('change'));
    const jump = $('#bytecodeContent .jump-source');
    check(
      jump.disabled && jump.title,
      'hidden synthetic method should not jump to another declaration',
    );
    $('#btnSource').click();
  });
}
