(function(){
  let theme='dark';
  try{
    const savedTheme=localStorage.getItem('mh-color-theme');
    if(savedTheme==='light'||savedTheme==='dark')theme=savedTheme;
  }catch(error){
    console.warn('Saved theme preference could not be read.',error);
  }
  document.documentElement.dataset.theme=theme;
  document.documentElement.style.colorScheme=theme;
})();
