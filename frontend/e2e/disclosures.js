export async function disclose(page, label) {
  if(label==='Travelers & chat'){
    const speak=page.getByRole('button',{name:'Speak',exact:true});
    if(await speak.getAttribute('aria-pressed')!=='true')await speak.click();
    const channel=page.getByRole('button',{name:label,exact:true});
    if(await channel.getAttribute('aria-pressed')!=='true')await channel.click();
    return;
  }
  const summary=page.getByText(label,{exact:true});
  if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
}

// The account menu under the avatar holds Journal, the Player's Guide and Ideas.
export async function openAccount(page) {
  const button=page.locator('#btn-account');
  if(await button.getAttribute('aria-expanded')!=='true')await button.click();
  return page.getByRole('menu',{name:'Account',exact:true});
}
