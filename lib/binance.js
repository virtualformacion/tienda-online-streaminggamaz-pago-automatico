export function centsFromUSDT(amount){
  const match=/^(\d{1,10})(?:\.(\d{1,2})0*)?$/.exec(amount);
  return match ? Number(match[1])*100+Number((match[2]||'').padEnd(2,'0')) : null;
}
