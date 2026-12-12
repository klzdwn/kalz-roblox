const fetch = require('node-fetch');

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

    const fetchBatchPrices = async (ids) => {
      let prices = {};
      if (!ids || ids.length === 0) return prices;
      const chunks = [];
      for (let i = 0; i < ids.length; i += 40) chunks.push(ids.slice(i, i + 40));
      await Promise.all(chunks.map(async (chunk) => {
        try {
          const dResp = await fetch('https://economy.roblox.com/v1/assets/' + chunk.join(',') + '/details');
          if (dResp.ok) {
            const dData = await dResp.json();
            dData.forEach(p => { prices[p.assetId] = p.LowestPrice || p.PriceInRobux || 0; });
          }
        } catch (e) {}
      }));
      return prices;
    };

    try {
      const headResp = await fetch(`https://thumbnails.roblox.com/v1/users/avatar-headshot?userIds=${userId}&size=420x420&format=Png&isCircular=false`);
      if (headResp.ok) {
        const hd = await headResp.json();
        if (hd.data && hd.data[0]) result.avatarHeadshot = hd.data[0].imageUrl;
      }
    } catch (e) {}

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
            if (!gameMap[key]) gameMap[key] = { name: gameName, image: 'https://via.placeholder.com/48', price: 0, purchases: 0, items: new Set() };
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
    
    // 1. INVENTORY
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

    // 2. AVATAR (WEARING, FX, ANIM)
    let wearingAssetIds = [];
    try {
      const av = await fetch('https://avatar.roblox.com/v1/users/' + userId + '/avatar', { headers: invHeaders });
      if (av.ok) {
        const avData = await av.json();
        const validTypes = ['Hat', 'Hair', 'Face', 'Neck', 'Shoulder', 'Front', 'Back', 'Waist', 'TShirt', 'Shirt', 'Pants'];
        
        const assets = (avData.assets || []).filter(a => a.assetType && validTypes.includes(a.assetType.name));
        
        // FIX FX: Ambil dari emotes & equippedGear
        const emotes = avData.emotes || [];
        const equippedGear = avData.equippedGear || [];
        const allFx = [...emotes, ...equippedGear].filter(item => item && item.assetId);

        const animList = (avData.assets || []).filter(a => a.assetType && a.assetType.name.includes('Animation'));
        
        const allIds = [...assets.map(a=>a.id), ...allFx.map(a=>a.assetId), ...animList.map(a=>a.id)];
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
        
        result.specialFx = allFx.map(a => ({ id: a.assetId, name: a.assetName || a.name || 'Special FX', image: thumbs[a.assetId] || 'https://via.placeholder.com/150?text=FX' }));
        
        result.animations = animList.map(a => ({ id: a.id, name: a.name, image: thumbs[a.id] || 'https://via.placeholder.com/150?text=Anim' }));
      }
    } catch (e) {}

    if (wearingAssetIds.length > 0) {
       const prices = await fetchBatchPrices(wearingAssetIds);
       result.wearing = result.wearing.map(w => {
          const p = prices[w.id] || 0;
          result.wearingValue += p;
          return { ...w, price: p };
       });
    }

    // 3. FIX LIMITED (Assets + Bundles)
    try {
      await new Promise(r => setTimeout(r, 300));
      const lim = await fetch('https://inventory.roblox.com/v1/users/' + userId + '/assets/collectibles?limit=100&sortOrder=Desc', { headers: invHeaders });
      if (lim.ok) {
        const limData = await lim.json();
        const items = limData.data || [];
        const ids = items.map(i => i.assetId);
        const prices = await fetchBatchPrices(ids);
        
        let thumbs = {};
        if (ids.length > 0) {
          const tr = await fetch('https://thumbnails.roblox.com/v1/assets?assetIds=' + ids.join(',') + '&size=150x150&format=Png');
          if (tr.ok) {
            const trd = await tr.json();
            trd.data.forEach(d => thumbs[d.targetId] = d.imageUrl);
          }
        }

        result.limited = items.map(i => {
          const p = prices[i.assetId] || 0;
          result.rapTotal += p;
          return { id: i.assetId, name: i.name, image: thumbs[i.assetId] || '', price: p };
        });
      }

      // TAMBAHAN: Tarik Bundle (buat Limited Head/Face yang berubah jadi Bundle)
      const bundles = await fetch(`https://inventory.roblox.com/v1/users/${userId}/bundles?limit=100`, { headers: invHeaders });
      if (bundles.ok) {
        const bData = await bundles.json();
        const bItems = bData.data || [];
        if (bItems.length > 0) {
          const bIds = bItems.map(b => b.id);
          const bThumb = await fetch('https://thumbnails.roblox.com/v1/bundles/thumbnails?bundleIds=' + bIds.join(',') + '&size=150x150&format=Png');
          let bThumbs = {};
          if (bThumb.ok) {
            const btd = await bThumb.json();
            btd.data.forEach(d => bThumbs[d.targetId] = d.imageUrl);
          }
          // Gabungin ke list limited (walau harga mungkin 0 karena API bundle gak kasih harga)
          bItems.forEach(b => {
             result.limited.push({ id: b.id, name: b.name, image: bThumbs[b.id] || '', price: 0, isBundle: true });
          });
        }
      }
    } catch (e) {}

    // 4. OUTFIT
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
                if (aIds.length > 0) {
                   const op = await fetchBatchPrices(aIds);
                   let oPrice = 0;
                   aIds.forEach(id => { oPrice += (op[id] || 0); });
                   o.price = oPrice;
                   result.outfitValue += oPrice;
                }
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
