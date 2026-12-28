// Results issued under an earlier permission never re-enable assistance.
let lifetime=new AbortController();
if(typeof window!=="undefined"&&window.addEventListener){
  for(const name of ["dongbean:assist-permission","playmate:profile-reset"]){
    window.addEventListener(name,()=>{
      const previous=lifetime;
      lifetime=new AbortController();
      previous.abort();
    });
  }
}
export function assistSignal(){return lifetime.signal}
