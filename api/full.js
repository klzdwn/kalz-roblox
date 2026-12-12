const fetch = require('node-fetch');

// Fungsi bantuan buat jeda (anti rate-limit)
const delay = ms => new Promise(res => setTimeout(res, ms));

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const { cookie, mode, type, target } = req.body || {};
    let clean = '';
    let headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

    if (type === 'cookie') {
      if (!cookie) return res.status(400).json({ error: 'Cookie required' });
      clean = cookie.replace(/^\.ROBLOSECURITY=/, '').replace(/;$/, '').trim();
      headers['Cookie'] = '.ROBLOSECURITY=' + clean;
    }

    let userId = null;
    let userName = null;
    let displayName = null;
    let createdDate = null;

    if (type === 'cookie') {
      const authResp = await fetch('https://users.roblox.com/v1/users/authenticated', { headers });
      if (!authResp.ok) return res.status(401).json({ error: 'Invalid cookie' });
      const auth = await authResp.json();
      userId = auth.id;
      userName = auth.name;
      displayName = auth.displayName;
    } else if (type === 'username') {
      if (!target) return res.status(400).json({ error: 'Username required' });
      const lookup = await fetch('https://users.roblox.com/v1/usernames/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usernames: [target], excludeBannedUsers: false })
      });
      const data = await lookup.json();
      if (!data.data || data.data.length === 0) return res.status(404).json({ error: 'User not found' });
      userId = data.data[0].id;
      userName = data.data[0].name;
      displayName = data.data[0].displayName;
    }

    try {
      const uResp = await fetch(`https://users.roblox.com/v1/users/${userId}`, { headers });
      if (uResp.ok) {
        const uData = await uResp.json();
        createdDate = uData.created;
      }
    } catch (e) {}

    const result = {
      user: { id: userId, name: userName, displayName, created: createdDate },
      avatarHeadshot: '',
      robux: 0,
      screenTimeDaily: [0, 0, 0, 0, 0, 0, 0],
      totalScreenTime: 0,
      transferLimitDaily: 500,
      transferLimitMonthly: 1000,
      savedPayment: 0,
      gamepasses: [],
      totalSpentGames: 0,
      invSummary: {},
      inventory: [],
      wearing: [],
      limited: [],
      specialFx: [],
      animations: [],
      outfits: [],
      wearingValue: 0,
      rapTotal: 0,
      outfitValue: 0
    };

    try {
      const headResp = await fetch(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=420x420&format=Png&isCircular=false`);
      if (headResp.ok) {
        const hd = await headResp.json();
        if (hd.data && hd.data[0]) result.avatarHeadshot = hd.data[0].imageUrl;
      }
    } catch (e) {}

    // --- DATA COOKIE SAJA ---
    if (type === 'cookie') {
      try {
        const r = await fetch('https://economy.roblox.com/v1/user/currency', { headers });
        if (r.ok) result.robux = (await r.json()).robux || 0;
      } catch (e) {}

      try {
        const s = await fetch('https://apis.roblox.com/screentime-service/v1/screentime-summary', { headers });
        if (s.ok) {
          const sd = await s.json();
          if (sd.dailyUsage) {
            result.screenTimeDaily = sd.dailyUsage.map(d => d.minutes || 0);
            result.totalScreenTime = sd.totalMinutes || 0;
          }
        }
      } catch (e) {}

      try {
        const p = await fetch('https://apis.roblox.com/payment-provider/v1/payment-methods', { headers });
        if (p.ok) {
          const pd = await p.json();
          result.savedPayment = pd.data ? pd.data.length : 0;
        }
      } catch (e) {}

      try {
        const tr = await fetch(`https://economy.roblox.com/v2/users/${userId}/transactions?transactionType=Purchase&limit=50`, { headers });
        if (tr.ok) {
          const trd = await tr.json();
          const purchases = trd.data || [];
          const gameMap = {};
          
          purchases.forEach(p => {
            let gameName = 'Unknown Game';
            let itemName = 'Unknown Item';
            let price = 0;

            if (p.currency && p.currency.amount) price = Math.abs(p.currency.amount);
            if (p.details) {
               itemName = p.details;
               gameName = p.details.split(' in ')[1] || p.details; 
            }
            if (p.agent && p.agent.name && p.agent.name !== userName) gameName = p.agent.name;

            const key = gameName;
            if (!gameMap[key]) {
              gameMap[key] = { name: gameName, image: 'https://via.placeholder.com/48', price: 0, purchases: 0, items: new Set() };
            }
            gameMap[key].price += price;
            gameMap[key].purchases += 1;
            if (itemName !== gameName) gameMap[key].items.add(itemName);
          });

          let realPurchases = Object.values(gameMap).map(g => ({ ...g, items: Array.from(g.items) }));
          realPurchases = realPurchases.filter(g => g.purchases > 0);
          result.gamepasses = realPurchases;
          result.totalSpentGames = realPurchases.reduce((acc, curr) => acc + curr.price, 0);
        }
      } catch (e) {}
    }

    const invHeaders = type === 'cookie' ? headers : {};
    
    // 1. INVENTORY SUMMARY
    try {
      const types = "Asset,GamePass,Badge,Hat,Hair,Face,Neck,Shoulder,Front,Back,Waist,TShirt,Shirt,Pants,Emote,Bundle";
      const inv = await fetch(`https://inventory.roblox.com/v2/users/${userId}/inventory?assetTypes=${types}&limit=100`, { headers: invHeaders });
      if (inv.ok) {
        const invData = await inv.json();
        const items = invData.data || [];
        const counts = { Hat: 0, Hair: 0, Face: 0, Neck: 0, Shoulder: 0, Front: 0, Back: 0, Waist: 0, TShirt: 0, Shirt: 0, Pants: 0, Asset: 0, Bundle: 0 };
        items.forEach(i => { if(counts[i.assetType] !== undefined) counts[i.assetType]++; });
        result.invSummary = counts;

        const assetIds = items.map(i => i.assetId);
        let thumbs = {};
        if (assetIds.length > 0) {
          const tr = await fetch('https://thumbnails.roblox.com/v1/assets?assetIds=' + assetIds.join(',') + '&size=150x150&format=Png');
          if (tr.ok) {
            const trd = await tr.json();
            trd.data.forEach(d => thumbs[d.targetId] = d.imageUrl);
          }
        }
        result.inventory = items.map(i => ({ id: i.assetId, name: i.name, image: thumbs[i.assetId] || '' }));
      }
    } catch (e) {}

    // 2. AVATAR (Wearing, FX, Anim)
    let wearingAssetIds = [];
    try {
      const av = await fetch('https://avatar.roblox.com/v1/users/' + userId + '/avatar', { headers: invHeaders });
      if (av.ok) {
        const avData = await av.json();
        
        // PISAHIN WEARING, FX, ANIMASI
        const validTypes = ['Hat', 'Hair', 'Face', 'Neck', 'Shoulder', 'Front', 'Back', 'Waist', 'TShirt', 'Shirt', 'Pants'];
        const assets = (avData.assets || []).filter(a => a.assetType && validTypes.includes(a.assetType.name));
        
        const fxAssets = (avData.assets || []).filter(a => a.assetType && a.assetType.name === 'SpecialFX');
        const animAssets = (avData.assets || []).filter(a => a.assetType && a.assetType.name.includes('Animation'));

        // Kumpulin semua ID buat ditarik thumbnail-nya sekaligus
        const allIds = [...assets.map(a=>a.id), ...fxAssets.map(a=>a.id), ...animAssets.map(a=>a.id)];
        let thumbs = {};
        if (allIds.length > 0) {
          const tr = await fetch('https://thumbnails.roblox.com/v1/assets?assetIds=' + allIds.join(',') + '&size=150x150&format=Png');
          if (tr.ok) {
            const trd = await tr.json();
            trd.data.forEach(d => thumbs[d.targetId] = d.imageUrl);
          }
        }

        wearingAssetIds = assets.map(a => a.id);
        result.wearing = assets.map(a => ({ id: a.id, name: a.name, image: thumbs[a.id] || '', price: 0 }));
        result.specialFx = fxAssets.map(a => ({ id: a.id, name: a.name, image: thumbs[a.id] || '' }));
        result.animations = animAssets.map(a => ({ id: a.id, name: a.name, image: thumbs[a.id] || 'https://via.placeholder.com/150?text=Anim' }));
      }
    } catch (e) {}

    // 3. HARGA WEARING (Anti Rate-Limit)
    if (wearingAssetIds.length > 0) {
       for(let i=0; i<wearingAssetIds.length; i++) {
         try {
           const dResp = await fetch('https://economy.roblox.com/v1/assets/' + wearingAssetIds[i] + '/details');
           if (dResp.ok) {
              const detail = await dResp.json();
              // Ambil LowestPrice (RAP) kalau ada, kalau ga ada PriceInRobux
              const price = detail.LowestPrice || detail.PriceInRobux || 0;
              const targetId = wearingAssetIds[i];
              result.wearing = result.wearing.map(w => {
                 if (w.id === targetId) { result.wearingValue += price; return { ...w, price }; }
                 return w;
              });
           }
         } catch(e) {}
         await delay(100); // Jeda biar ga diblokir Roblox
       }
    }

    // 4. HARGA LIMITED (Anti Rate-Limit)
    try {
      const lim = await fetch('https://inventory.roblox.com/v1/users/' + userId + '/assets/collectibles?limit=100&sortOrder=Desc', { headers: invHeaders });
      if (lim.ok) {
        const limData = await lim.json();
        const items = limData.data || [];
        for(let i=0; i<items.length; i++) {
          const item = items[i];
          let price = 0;
          try {
            const dResp = await fetch('https://economy.roblox.com/v1/assets/' + item.assetId + '/details');
            if (dResp.ok) {
               const detail = await dResp.json();
               price = detail.LowestPrice || detail.PriceInRobux || 0;
            }
            const tr = await fetch('https://thumbnails.roblox.com/v1/assets?assetIds=' + item.assetId + '&size=150x150&format=Png');
            let imgUrl = '';
            if (tr.ok) {
              const trd = await tr.json();
              if(trd.data && trd.data[0]) imgUrl = trd.data[0].imageUrl;
            }
            result.rapTotal += price;
            result.limited.push({ id: item.assetId, name: item.name, image: imgUrl, price });
          } catch(e) {}
          await delay(100);
        }
      }
    } catch (e) {}

    // 5. HARGA OUTFIT (Anti Rate-Limit)
    try {
      const out = await fetch('https://avatar.roblox.com/v1/users/' + userId + '/outfits?page=1&itemsPerPage=20', { headers: invHeaders });
      if (out.ok) {
        const outData = await out.json();
        const outfits = outData.data || [];
        
        for (let o of outfits) {
           o.price = 0;
           try {
             const oThumb = await fetch(`https://thumbnails.roblox.com/v1/users/outfits?userOutfitIds=${o.id}&size=150x150&format=Png`);
             if (oThumb.ok) {
                const otd = await oThumb.json();
                if (otd.data && otd.data[0]) o.image = otd.data[0].imageUrl;
             }
             
             const oDetail = await fetch(`https://avatar.roblox.com/v1/outfits/${o.id}/details`, { headers: invHeaders });
             if (oDetail.ok) {
                const od = await oDetail.json();
                const aIds = (od.assets || []).map(a => a.id);
                
                for(let i=0; i<aIds.length; i++) {
                  try {
                    const op = await fetch('https://economy.roblox.com/v1/assets/' + aIds[i] + '/details');
                    if (op.ok) {
                      const opd = await op.json();
                      o.price += (opd.LowestPrice || opd.PriceInRobux || 0);
                    }
                  } catch(e) {}
                  await delay(100); // Jeda
                }
                result.outfitValue += o.price;
             }
           } catch(e) { o.price = 0; }
        }
        result.outfits = outfits;
      }
    } catch (e) {}

    res.status(200).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};
