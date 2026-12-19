export async function disclose(page, label) {
  const summary=page.getByText(label,{exact:true});
  if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
}

// The account menu under the avatar holds Journal, the Player's Guide and Ideas.
export async function openAccount(page) {
  const button=page.locator('#btn-account');
  if(await button.getAttribute('aria-expanded')!=='true')await button.click();
  return page.getByRole('menu',{name:'Account',exact:true});
}
