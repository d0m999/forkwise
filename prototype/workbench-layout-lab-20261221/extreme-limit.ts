      const path:Size[]=[wide,[2560,1440],[801,481],[800,481],[799,481],[641,719],[479,832],[400,481],[390,844],[360,640],
        [640,479],[820,450],[900,360],[1280,420]];
      const seen=new Map<string,Frame>();
      for(const [i,s] of [...path,...path.slice(0,-1).reverse()].entries()){
        await size(s);
        const {current:v,tools}=await audit('cross-'+i);
        expect.soft(v.actual.zoom).toBe(1);
        if(tools.modal)continue;
        const k=s.join('x'),before=seen.get(k);
        if(before){
          save('return',{key:k,restored:same(before,v),before:before.actual,after:v.actual});
          expect.soft(same(before,v),k+' return').toBe(true);
        }else seen.set(k,v);
      }
      for(const [i,s] of ([[521,481],[639,479],[640,480],[641,481],[800,479],[819,449],[821,451],[899,359],[901,361],[1279,419],[1281,421],wide] as Size[]).entries()){
        await size(s);await audit('adjacent-'+i);
      }
