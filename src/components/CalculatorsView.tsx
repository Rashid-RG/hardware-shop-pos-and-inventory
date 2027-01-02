import {businessEstimate,sellingEstimate,tileCount,tileOrder,paintEstimate,timberEstimate,orderEstimate} from '../utils/estimates';
import {moneyTimesQuantity,sumMoney,validStoredMoney} from '../utils/invoiceTotals';
import {billingModes,isBillingMode,type BillingMode} from '../utils/billingMode';
import {unitCount} from '../utils/productPacks';
import {useResumeForm} from './WorkspaceResume';
import React, { useState } from 'react';
import { Paintbrush, Hammer, Layers, ShieldAlert, BadgePercent, Coins, ClipboardList } from 'lucide-react';

import type { Product, QuotationItem } from '../types';

export type EstimateDraft = { item: QuotationItem; notes: string };

interface CalculatorsViewProps {
  products?: Product[];
  canSelectPriceTier?: boolean;
  onQuote?: (draft: EstimateDraft) => void;
  taxConfig?: {
    taxRate: number;
    activeShopId?:string;
    shopProfiles?:Array<{id:string;taxRate?:number}>;
    currency: string;
  };
}

export default function CalculatorsView({ products = [], canSelectPriceTier=false, onQuote, taxConfig = { taxRate: 18, currency: 'LKR' } }: CalculatorsViewProps) {
  const [subTab, setSubTab] = useState<'tile' | 'concrete' | 'paint' | 'brick-steel-timber' | 'business'>('tile');

  // --- 1. Tile Calculator States ---
  const [roomLength, setRoomLength] = useState<number>(12);
  const [roomWidth, setRoomWidth] = useState<number>(12);
  const [tileSizePreset, setTileSizePreset] = useState<string>('2x2'); // '1x1', '2x2', '2x4', '4x2', '12x24', '24x24', 'custom'
  const [customTileLength, setCustomTileLength] = useState<number>(2); // in feet
  const [customTileWidth, setCustomTileWidth] = useState<number>(2); // in feet
  const [manualSize, setTilesPerBox] = useState<number>(4);
  const [productId, setProductId] = useState('');
  const [stockUnit, setStockUnit] = useState<'' | 'box' | 'tile'>('');
  const shopTax=taxConfig.shopProfiles?.find(shop=>shop.id===taxConfig.activeShopId)?.taxRate??taxConfig.taxRate;
  const catalog = products.filter(product => (!taxConfig.activeShopId||product.shopId===taxConfig.activeShopId)&&product.status !== 'Inactive' && !product.variants?.length && !product.saleRules?.measure);
  const product = catalog.find(entry => entry.id === productId);
  const [chosenUnit,chooseUnit]=useState('');
  const [tier,setTier]=useState<BillingMode>('retail');
  const [discountKind,setDiscountKind]=useState<'invoice'|'item'>('invoice');
  const units=product?.sharedStockUnits?.units;
  const unit=chosenUnit?units?.find(u=>u.id===chosenUnit):
    units?.find(u=>/^box(es)?$/i.test(u.label.trim()))??units?.find(u=>u.baseUnits===1);
  const tilesPerBox=unit?.baseUnits??manualSize;
  const mode=canSelectPriceTier?tier:'retail';
  const [manualPrice, setPricePerBox] = useState<number>(2500);
  const [tileWaste, setTileWaste] = useState<number>(10); // in percent
  const [tileDeductions, setTileDeductions] = useState<number>(0); // non-tiled areas (sq.ft)

  // --- 2. Concrete/Cement States ---
  const [slabLength, setSlabLength] = useState<number>(20);
  const [slabWidth, setSlabWidth] = useState<number>(15);
  const [slabThickness, setSlabThickness] = useState<number>(4); // in inches
  const [concreteRatio, setConcreteRatio] = useState<string>('1:2:4'); // cement:sand:aggregate

  // --- 3. Paint Calculator States ---
  const [wallHeight, setWallHeight] = useState<number>(10);
  const [wallPerimeter, setWallPerimeter] = useState<number>(44); // sum of all walls length
  const [doorsCount, setDoorsCount] = useState<number>(1);
  const [windowsCount, setWindowsCount] = useState<number>(2);
  const [paintCoats, setPaintCoats] = useState<number>(2);
  const [paintCoverage, setPaintCoverage] = useState<number>(350); // sq.ft per gallon

  // --- 4. Bricks, Steel, Timber States ---
  const [wallL, setWallL] = useState<number>(30);
  const [wallH, setWallH] = useState<number>(10);
  const [wallT, setWallT] = useState<number>(9); // 4.5 or 9 inches
  const [brickL, setBrickL] = useState<number>(9);
  const [brickW, setBrickW] = useState<number>(4.5);
  const [brickH, setBrickH] = useState<number>(3);

  const [steelDiameter, setSteelDiameter] = useState<number>(12); // mm
  const [steelLength, setSteelLength] = useState<number>(40); // feet

  const [timberL, setTimberL] = useState<number>(12); // feet
  const [timberW, setTimberW] = useState<number>(4); // inches
  const [timberH, setTimberH] = useState<number>(2); // inches
  const [timberQty, setTimberQty] = useState<number>(10);
  const [timberPriceCft, setTimberPriceCft] = useState<number>(3500);

  // --- 5. Business Calculator States ---
  const [basePrice, setBasePrice] = useState<number>(1500);
  const [discountPct, setDiscountPct] = useState<number>(10);
  const [vatPct, setVatPct] = useState<number>(shopTax);

  const [costPrice, setCostPrice] = useState<number>(1000);
  const [marginPct, setMarginPct] = useState<number>(25);
  const [markupPct, setMarkupPct] = useState<number>(33.33);

  const [annualDemand, setAnnualDemand] = useState<number>(5000);
  const [orderingCost, setOrderingCost] = useState<number>(150);
  const [holdingCost, setHoldingCost] = useState<number>(12); // per unit per year
  const [leadTimeDays, setLeadTimeDays] = useState<number>(7);
  useResumeForm({
    subTab,roomLength,roomWidth,tileSizePreset,customTileLength,customTileWidth,
    tilesPerBox:manualSize,productId,stockUnit,manualPrice,chosenUnit,tier,discountKind,tileWaste,tileDeductions,
    slabLength,slabWidth,slabThickness,concreteRatio,wallHeight,wallPerimeter,
    doorsCount,windowsCount,paintCoats,paintCoverage,wallL,wallH,
    wallT,brickL,brickW,brickH,steelDiameter,steelLength,
    timberL,timberW,timberH,timberQty,timberPriceCft,basePrice,
    discountPct,vatPct,costPrice,marginPct,markupPct,annualDemand,
    orderingCost,holdingCost,leadTimeDays
  },s=>{
    setSubTab(s.subTab);setRoomLength(s.roomLength);setRoomWidth(s.roomWidth);
    setTileSizePreset(s.tileSizePreset);setCustomTileLength(s.customTileLength);setCustomTileWidth(s.customTileWidth);
    chooseUnit(s.chosenUnit||'');
    setTier(canSelectPriceTier&&isBillingMode(s.tier)?s.tier:'retail');
    setDiscountKind(s.discountKind==='item'?'item':'invoice');
    setTilesPerBox(s.tilesPerBox);setProductId(s.productId);setStockUnit(s.stockUnit);
    setPricePerBox(s.manualPrice);setTileWaste(s.tileWaste);setTileDeductions(s.tileDeductions);
    setSlabLength(s.slabLength);setSlabWidth(s.slabWidth);setSlabThickness(s.slabThickness);
    setConcreteRatio(s.concreteRatio);setWallHeight(s.wallHeight);setWallPerimeter(s.wallPerimeter);
    setDoorsCount(s.doorsCount);setWindowsCount(s.windowsCount);setPaintCoats(s.paintCoats);
    setPaintCoverage(s.paintCoverage);setWallL(s.wallL);setWallH(s.wallH);
    setWallT(s.wallT);setBrickL(s.brickL);setBrickW(s.brickW);
    setBrickH(s.brickH);setSteelDiameter(s.steelDiameter);setSteelLength(s.steelLength);
    setTimberL(s.timberL);setTimberW(s.timberW);setTimberH(s.timberH);
    setTimberQty(s.timberQty);setTimberPriceCft(s.timberPriceCft);setBasePrice(s.basePrice);
    setDiscountPct(s.discountPct);setVatPct(s.vatPct);setCostPrice(s.costPrice);
    setMarginPct(s.marginPct);setMarkupPct(s.markupPct);setAnnualDemand(s.annualDemand);
    setOrderingCost(s.orderingCost);setHoldingCost(s.holdingCost);setLeadTimeDays(s.leadTimeDays);
  });

  // ==========================================
  // CALCULATIONS
  // ==========================================

  // 1. Tile calculations
  const rawRoomArea = roomLength * roomWidth; // sq.ft
  const roomArea = Math.max(0, rawRoomArea - tileDeductions); // Deduct non-tiled areas (e.g. doors)
  let tileLength = customTileLength;
  let tileWidth = customTileWidth;
  if (tileSizePreset === '1x1') { tileLength = 1; tileWidth = 1; }
  else if (tileSizePreset === '2x2') { tileLength = 2; tileWidth = 2; }
  else if (tileSizePreset === '2x4') { tileLength = 2; tileWidth = 4; }
  else if (tileSizePreset === '4x2') { tileLength = 4; tileWidth = 2; }
  else if (tileSizePreset === '12x24') { tileLength = 1; tileWidth = 2; } // 12x24 in is 1x2 ft
  else if (tileSizePreset === '24x24') { tileLength = 2; tileWidth = 2; } // 24x24 in is 2x2 ft

  const tileArea = tileLength * tileWidth; // sq.ft
  const required=(extra:number)=>tileCount(roomLength,roomWidth,tileDeductions,tileLength,tileWidth,extra);
  const netTiles=required(0), totalTilesRequired=required(tileWaste);
  const tileWasteQty=Math.max(0,totalTilesRequired-netTiles);
  const boxesRequired=tilesPerBox>0?Math.ceil(totalTilesRequired/tilesPerBox):0;
  const remainingStock=boxesRequired*tilesPerBox-totalTilesRequired;
  let order:ReturnType<typeof tileOrder>|undefined,problem='';
  if(product){
    try{order=tileOrder(product,totalTilesRequired,mode,canSelectPriceTier,unit?.id||'',stockUnit,manualSize,shopTax);}
    catch(error){problem=(error as Error).message;}
  }else if(productId)problem='Product unavailable. Select another product or a manual estimate.';
  else if(!totalTilesRequired||!Number.isSafeInteger(boxesRequired)||!Number.isSafeInteger(manualSize)||manualSize<1||!Number.isSafeInteger(boxesRequired*manualSize)||!validStoredMoney(manualPrice)||manualPrice>1e9||
    !validStoredMoney(moneyTimesQuantity(manualPrice,boxesRequired)))problem='Check dimensions, whole pack size and price (up to two decimals).';
  const priceReady=!problem;
  const pricePerBox=order?.packPrice??manualPrice;
  const tileTotalCost=order?.total??moneyTimesQuantity(manualPrice,boxesRequired);
  const stockLabel=product?.sharedStockUnits?.baseUnit??(stockUnit==='box'?'Box':'Piece');

  // Adhesive & Grout Estimates (Standard builders' formula)
  // Thinset mortar / adhesive: ~0.15 bags per sq.ft (25kg bags)
  // Grout: ~0.10 kg per sq.ft
  const adhesiveBags = Math.ceil(roomArea * 0.15);
  const groutKg = Math.ceil(roomArea * 0.1);

  // 2. Concrete/Cement calculations
  const slabVolumeCft = slabLength * slabWidth * (slabThickness / 12);
  const slabVolumeCum = slabVolumeCft * 0.0283168; // cft to cubic meters
  // Dry volume is 1.54 times wet volume
  const dryVolumeCum = slabVolumeCum * 1.54;
  // cement:sand:aggregate proportions
  let cementParts = 1, sandParts = 2, aggParts = 4;
  if (concreteRatio === '1:1.5:3') { cementParts = 1; sandParts = 1.5; aggParts = 3; }
  else if (concreteRatio === '1:3:6') { cementParts = 1; sandParts = 3; aggParts = 6; }
  const totalParts = cementParts + sandParts + aggParts;

  // 1 cum of dry concrete requires ~30 bags of cement (depending on mix)
  // For 1:2:4 mix: cement volume = (1/7)*dryVolume. Cement bags = cementVolume / 0.035
  const cementBags = Math.ceil((cementParts / totalParts) * dryVolumeCum / 0.035);
  const sandVolumeCft = Math.ceil((sandParts / totalParts) * dryVolumeCum * 35.3147); // cum to cft
  const aggVolumeCft = Math.ceil((aggParts / totalParts) * dryVolumeCum * 35.3147);

  // 3. Paint calculations
  const grossWallArea = wallPerimeter * wallHeight;
  const doorArea = doorsCount * 21; // standard door ~21 sq.ft
  const windowArea = windowsCount * 15; // standard window ~15 sq.ft
  const netWallArea = Math.max(0, grossWallArea - doorArea - windowArea);
  const totalPaintArea = netWallArea * paintCoats;
  // 1 Gallon of paint covers ~350-400 sq.ft
  const paint=paintEstimate(wallPerimeter,wallHeight,doorsCount,windowsCount,paintCoats,paintCoverage);

  // 4a. Brick calculations
  const wallVolumeCft = wallL * wallH * (wallT / 12);
  // Volume of brick with mortar (standard brick 9 x 4.5 x 3 inches + 0.5 inch mortar)
  const brickVolumeWithMortarCft = ((brickL + 0.5) * (brickW + 0.5) * (brickH + 0.5)) / 1728;
  const bricksCount = brickVolumeWithMortarCft > 0 ? Math.ceil(wallVolumeCft / brickVolumeWithMortarCft) : 0;
  // Mortar is roughly 30% of wall volume
  const mortarVolumeCft = wallVolumeCft * 0.3;
  // 1 bag of cement + 3 cft sand covers ~10 cft mortar
  const brickCementBags = Math.ceil(mortarVolumeCft / 10);
  const brickSandCft = Math.ceil(brickCementBags * 3);

  // 4b. Steel weight (Standard formula: weight per meter = D^2 / 162.2)
  const steelLengthMeters = steelLength * 0.3048; // feet to meters
  const steelWeightKg = ((steelDiameter * steelDiameter) / 162.2) * steelLengthMeters;

  // 4c. Timber volume
  const singleTimberCft = (timberL * (timberW / 12) * (timberH / 12));
  const totalTimberCft = singleTimberCft * timberQty;
  const timberTotalCost=timberEstimate(timberL,timberW,timberH,timberQty,timberPriceCft);

  // 5. Business calculations
  const bill=businessEstimate(basePrice,discountPct,vatPct,discountKind);
  const costFromMargin=sellingEstimate(costPrice,marginPct,'margin');
  const costFromMarkup=sellingEstimate(costPrice,markupPct,'markup');

  const inventory=orderEstimate(annualDemand,orderingCost,holdingCost,leadTimeDays);
  const validDimensions=(...args:number[])=>args.every(x=>x>0&&x<=1e9);
  const concreteOK=validDimensions(slabLength,slabWidth,slabThickness)&&[cementBags,sandVolumeCft,aggVolumeCft].every(Number.isSafeInteger);
  const brickOK=validDimensions(wallL,wallH,wallT)&&[bricksCount,brickCementBags,brickSandCft].every(Number.isSafeInteger);
  const steelOK=validDimensions(steelDiameter,steelLength)&&steelWeightKg<=Number.MAX_SAFE_INTEGER;

  return (
    <div className="w-full min-w-0 space-y-2 text-slate-800">
      <nav aria-label="Calculator categories" className="flex flex-wrap gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
        <button
          aria-pressed={subTab === 'tile'}
          onClick={() => setSubTab('tile')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
            subTab === 'tile' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200/80'
          }`}
        >
          <Layers className="w-4 h-4" />
          Tiles
        </button>
        <button
          aria-pressed={subTab === 'concrete'}
          onClick={() => setSubTab('concrete')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
            subTab === 'concrete' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200/80'
          }`}
        >
          <Hammer className="w-4 h-4" />
          Cement & Concrete
        </button>
        <button
          aria-pressed={subTab === 'paint'}
          onClick={() => setSubTab('paint')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
            subTab === 'paint' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200/80'
          }`}
        >
          <Paintbrush className="w-4 h-4" />
          Paint
        </button>
        <button
          aria-pressed={subTab === 'brick-steel-timber'}
          onClick={() => setSubTab('brick-steel-timber')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
            subTab === 'brick-steel-timber' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200/80'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          Bricks, Steel & Timber
        </button>
        <button
          aria-pressed={subTab === 'business'}
          onClick={() => setSubTab('business')}
          className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${
            subTab === 'business' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-200/80'
          }`}
        >
          <BadgePercent className="w-4 h-4" />
          Business & Inventory
        </button>
      </nav>

      {subTab === 'tile' && (
        <section aria-label="Tile order estimate" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <div>
            <h2 className="text-base font-bold">{problem?'Check tile estimate':unitCount(boxesRequired,unit?.label||'Box')+' · '+(boxesRequired*tilesPerBox)+' tiles'}</h2>
            {problem?<p role="alert">{problem}</p>:<p className="text-sm text-slate-700">
              {taxConfig.currency} {tileTotalCost.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})} before tax and transport
            </p>}
            {product && order && <p className="mt-1 text-sm">
              <strong className="capitalize">{mode} price</strong>{order.bulkDiscount>0&&<span> · {order.bulkDiscount}% bulk discount included</span>} · {unitCount(product.quantity,stockLabel)} in stock · {unitCount(Math.max(0,order.stock-product.quantity),stockLabel)} short
            </p>}
          </div>
          {onQuote && product && order && (
            <button type="button"
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white"
              onClick={() => onQuote({
                item:order.item,
                notes:'Original tile estimate · '+totalTilesRequired+' tiles needed. '+tilesPerBox+' per '+(unit?.label||'box')+'. Quoted per '+(unit?.label||stockUnit)+'.',
              })}>Add to quotation</button>
          )}
        </section>
      )}

      {/* Calculator Body */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-2 items-start">

        {/* Inputs (Left Panel) */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-3 space-y-3 shadow-sm lg:max-h-[70dvh] lg:overflow-y-auto overscroll-contain">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-600 mb-2">Estimate inputs</h2>

          {/* TILE CALCULATOR INPUTS */}
          {subTab === 'tile' && (
            <>
              <label className="block space-y-1 text-xs text-slate-700">
                <span>Stock product</span>
                <select className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900"
                  aria-label="Stock product" value={productId} onChange={event => { chooseUnit(''); setProductId(event.target.value); setStockUnit(''); }}>
                  <option value="">Manual estimate</option>
                  {productId&&!product&&<option value={productId}>Unavailable product</option>}
                  {catalog.map(entry => <option key={entry.id} value={entry.id}>{entry.name} · {entry.sku}</option>)}
                </select>
              </label>
              {product&&canSelectPriceTier&&<label className="block text-sm">Pricing
                <select aria-label="Estimate pricing" className="ml-2 rounded border p-2 capitalize" value={mode} onChange={e=>setTier(e.target.value as BillingMode)}>
                  {billingModes.map(m=><option key={m} value={m}>{m}</option>)}
                </select>
              </label>}
              {units&&<label className="block text-sm">Selling unit
                <select aria-label="Estimate selling unit" className="ml-2 rounded border p-2" value={unit?.id||''} onChange={e=>chooseUnit(e.target.value)}>
                  {!unit&&<option value="">Select selling unit</option>}
                  {units.map(u=><option key={u.id} value={u.id}>{u.label} · {unitCount(u.baseUnits,stockLabel)}</option>)}
                </select>
              </label>}
              {product && !units && (
                <label className="block space-y-1 text-xs text-slate-700">
                  <span>How is this product counted in stock?</span>
                  <select className="w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-900"
                    value={stockUnit} onChange={event => setStockUnit(event.target.value as typeof stockUnit)}>
                    <option value="">Select the stock unit</option>
                    <option value="box">One stock unit is one box</option>
                    <option value="tile">One stock unit is one tile</option>
                  </select>
                </label>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ars-calc-room-length-ft" className="text-xs text-slate-700">Room Length (ft)</label>
                  <input id="ars-calc-room-length-ft"
                    type="number"
                    value={roomLength}
                    onChange={(e) => setRoomLength(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ars-calc-room-width-ft" className="text-xs text-slate-700">Room Width (ft)</label>
                  <input id="ars-calc-room-width-ft"
                    type="number"
                    value={roomWidth}
                    onChange={(e) => setRoomWidth(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="ars-calc-tile-size-presets" className="text-xs text-slate-700">Tile Size Presets</label>
                <select id="ars-calc-tile-size-presets"
                  value={tileSizePreset}
                  onChange={(e) => setTileSizePreset(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="1x1">1×1 ft</option>
                  <option value="2x2">2×2 ft (Standard)</option>
                  <option value="2x4">2×4 ft</option>
                  <option value="4x2">4×2 ft</option>
                  <option value="12x24">12×24 in</option>
                  <option value="24x24">24×24 in</option>
                  <option value="custom">Custom Dimensions</option>
                </select>
              </div>

              {tileSizePreset === 'custom' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-tile-length-ft" className="text-xs text-slate-700">Tile Length (ft)</label>
                    <input id="ars-calc-tile-length-ft"
                      type="number"
                      step="0.1"
                      value={customTileLength}
                      onChange={(e) => setCustomTileLength(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-tile-width-ft" className="text-xs text-slate-700">Tile Width (ft)</label>
                    <input id="ars-calc-tile-width-ft"
                      type="number"
                      step="0.1"
                      value={customTileWidth}
                      onChange={(e) => setCustomTileWidth(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ars-calc-tiles-per-box" className="text-xs text-slate-700">Tiles per {unit?.label||'Box'}</label>
                  <input id="ars-calc-tiles-per-box"
                    type="number"
                    readOnly={!!units} value={units&&!unit?'':tilesPerBox}
                    onChange={(e) => setTilesPerBox(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ars-calc-waste-factor" className="text-xs text-slate-700">Waste Factor (%)</label>
                  <input id="ars-calc-waste-factor"
                    type="number"
                    value={tileWaste}
                    onChange={(e) => setTileWaste(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ars-calc-price-per-box" className="text-xs text-slate-700">Price per {unit?.label||'Box'} ({taxConfig.currency})</label>
                  <input id="ars-calc-price-per-box"
                    type="number"
                    value={priceReady||!product ? pricePerBox : ''}
                    readOnly={!!product}
                    onChange={(e) => setPricePerBox(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ars-calc-deduction-doors-pillars-sq-ft" className="text-xs text-slate-700">Deduction (Doors/Pillars) (sq.ft)</label>
                  <input id="ars-calc-deduction-doors-pillars-sq-ft"
                    type="number"
                    value={tileDeductions}
                    onChange={(e) => setTileDeductions(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                    placeholder="e.g. 21"
                  />
                </div>
              </div>
            </>
          )}

          {/* CONCRETE CALCULATOR INPUTS */}
          {subTab === 'concrete' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ars-calc-slab-length-ft" className="text-xs text-slate-700">Slab Length (ft)</label>
                  <input id="ars-calc-slab-length-ft"
                    type="number"
                    value={slabLength}
                    onChange={(e) => setSlabLength(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ars-calc-slab-width-ft" className="text-xs text-slate-700">Slab Width (ft)</label>
                  <input id="ars-calc-slab-width-ft"
                    type="number"
                    value={slabWidth}
                    onChange={(e) => setSlabWidth(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label htmlFor="ars-calc-slab-thickness-inches" className="text-xs text-slate-700">Slab Thickness (inches)</label>
                <input id="ars-calc-slab-thickness-inches"
                  type="number"
                  value={slabThickness}
                  onChange={(e) => setSlabThickness(Number(e.target.value))}
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="ars-calc-concrete-proportions-mix" className="text-xs text-slate-700">Concrete Proportions Mix</label>
                <select id="ars-calc-concrete-proportions-mix"
                  value={concreteRatio}
                  onChange={(e) => setConcreteRatio(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                >
                  <option value="1:2:4">1:2:4 (M15 - Foundations & Slabs)</option>
                  <option value="1:1.5:3">1:1.5:3 (M20 - RCC Beams & Columns)</option>
                  <option value="1:3:6">1:3:6 (M10 - Plain Cement Concrete)</option>
                </select>
              </div>
            </>
          )}

          {/* PAINT CALCULATOR INPUTS */}
          {subTab === 'paint' && (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ars-calc-wall-perimeter-total-length-in-ft" className="text-xs text-slate-700">Wall Perimeter (total length in ft)</label>
                  <input id="ars-calc-wall-perimeter-total-length-in-ft"
                    type="number"
                    value={wallPerimeter}
                    onChange={(e) => setWallPerimeter(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ars-calc-wall-height-ft" className="text-xs text-slate-700">Wall Height (ft)</label>
                  <input id="ars-calc-wall-height-ft"
                    type="number"
                    value={wallHeight}
                    onChange={(e) => setWallHeight(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ars-calc-number-of-doors" className="text-xs text-slate-700">Number of Doors</label>
                  <input id="ars-calc-number-of-doors"
                    type="number"
                    value={doorsCount}
                    onChange={(e) => setDoorsCount(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ars-calc-number-of-windows" className="text-xs text-slate-700">Number of Windows</label>
                  <input id="ars-calc-number-of-windows"
                    type="number"
                    value={windowsCount}
                    onChange={(e) => setWindowsCount(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="ars-calc-number-of-coats" className="text-xs text-slate-700">Number of Coats</label>
                  <input id="ars-calc-number-of-coats"
                    type="number"
                    value={paintCoats}
                    onChange={(e) => setPaintCoats(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label htmlFor="ars-calc-coverage-sq-ft-gal" className="text-xs text-slate-700">Coverage (sq.ft/US gallon)</label>
                  <input id="ars-calc-coverage-sq-ft-gal"
                    type="number"
                    value={paintCoverage}
                    onChange={(e) => setPaintCoverage(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>
            </>
          )}

          {/* BRICKS, STEEL & TIMBER INPUTS */}
          {subTab === 'brick-steel-timber' && (
            <div className="space-y-6">
              {/* Bricks Section */}
              <div className="space-y-2 border-b border-slate-200 pb-4">
                <h3 className="text-xs font-bold text-indigo-800 uppercase tracking-wide">Wall & Brick Dimensions</h3>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-wall-length-ft" className="text-xs text-slate-700">Wall Length (ft)</label>
                    <input id="ars-calc-wall-length-ft"
                      type="number"
                      value={wallL}
                      onChange={(e) => setWallL(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-wall-height-ft-alt" className="text-xs text-slate-700">Wall Height (ft)</label>
                    <input id="ars-calc-wall-height-ft-alt"
                      type="number"
                      value={wallH}
                      onChange={(e) => setWallH(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-thickness-in" className="text-xs text-slate-700">Thickness (in)</label>
                    <select id="ars-calc-thickness-in"
                      value={wallT}
                      onChange={(e) => setWallT(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    >
                      <option value={4.5}>4.5 in (Single)</option>
                      <option value={9}>9 in (Double)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Steel Section */}
              <div className="space-y-2 border-b border-slate-200 pb-4">
                <h3 className="text-xs font-bold text-indigo-800 uppercase tracking-wide">Steel Bar Specification</h3>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-diameter-mm" className="text-xs text-slate-700">Diameter (mm)</label>
                    <input id="ars-calc-diameter-mm"
                      type="number"
                      value={steelDiameter}
                      onChange={(e) => setSteelDiameter(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-total-length-ft" className="text-xs text-slate-700">Total Length (ft)</label>
                    <input id="ars-calc-total-length-ft"
                      type="number"
                      value={steelLength}
                      onChange={(e) => setSteelLength(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Timber Section */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-indigo-800 uppercase tracking-wide">Timber / Planks Estimation</h3>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-length-ft" className="text-xs text-slate-700">Length (ft)</label>
                    <input id="ars-calc-length-ft"
                      type="number"
                      value={timberL}
                      onChange={(e) => setTimberL(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-width-in" className="text-xs text-slate-700">Width (in)</label>
                    <input id="ars-calc-width-in"
                      type="number"
                      value={timberW}
                      onChange={(e) => setTimberW(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-thickness-in-alt" className="text-xs text-slate-700">Thickness (in)</label>
                    <input id="ars-calc-thickness-in-alt"
                      type="number"
                      value={timberH}
                      onChange={(e) => setTimberH(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-quantity" className="text-xs text-slate-700">Quantity</label>
                    <input id="ars-calc-quantity"
                      type="number"
                      value={timberQty}
                      onChange={(e) => setTimberQty(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-price-cft" className="text-xs text-slate-700">Price / CFT</label>
                    <input id="ars-calc-price-cft"
                      type="number"
                      value={timberPriceCft}
                      onChange={(e) => setTimberPriceCft(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* BUSINESS CALCULATOR INPUTS */}
          {subTab === 'business' && (
            <div className="space-y-6">
              {/* Discount/VAT */}
              <div className="space-y-2 border-b border-slate-200 pb-4">
                <h3 className="text-xs font-bold text-indigo-800 uppercase tracking-wide">Price, discount & tax</h3>
                <label className="block text-sm">Discount type
                  <select aria-label="Discount type" className="ml-2 rounded border p-2" value={discountKind} onChange={e=>setDiscountKind(e.target.value as typeof discountKind)}>
                    <option value="invoice">Invoice discount</option><option value="item">Item discount</option>
                  </select>
                </label>
                <p className="text-xs">{discountKind==='invoice'?'Tax uses the subtotal before the invoice discount.':'The item discount reduces the taxable subtotal.'}</p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-base-price" className="text-xs text-slate-700">Base Price</label>
                    <input id="ars-calc-base-price" min="0" step="0.01"
                      type="number"
                      value={basePrice}
                      onChange={(e) => setBasePrice(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-discount" className="text-xs text-slate-700">Discount (%)</label>
                    <input id="ars-calc-discount" min="0" step="0.01" max="100"
                      type="number"
                      value={discountPct}
                      onChange={(e) => setDiscountPct(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-vat" className="text-xs text-slate-700">VAT (%)</label>
                    <input id="ars-calc-vat" min="0" step="0.01" max="100"
                      type="number"
                      value={vatPct}
                      onChange={(e) => setVatPct(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Margins */}
              <div className="space-y-2 border-b border-slate-200 pb-4">
                <h3 className="text-xs font-bold text-indigo-800 uppercase tracking-wide">Margins & Markup</h3>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-cost-price" className="text-xs text-slate-700">Cost Price</label>
                    <input id="ars-calc-cost-price" min="0" step="0.01"
                      type="number"
                      value={costPrice}
                      onChange={(e) => setCostPrice(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-margin" className="text-xs text-slate-700">Margin (%)</label>
                    <input id="ars-calc-margin" min="0" step="0.01" max="99.99"
                      type="number"
                      value={marginPct}
                      onChange={(e) => setMarginPct(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-markup" className="text-xs text-slate-700">Markup (%)</label>
                    <input id="ars-calc-markup" min="0" step="0.01"
                      type="number"
                      value={markupPct}
                      onChange={(e) => setMarkupPct(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* EOQ and Safety stock */}
              <div className="space-y-2">
                <h3 className="text-xs font-bold text-indigo-800 uppercase tracking-wide">EOQ & Safety Stock Metrics</h3>
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-annual-demand-units" className="text-xs text-slate-700">Annual Demand (units)</label>
                    <input id="ars-calc-annual-demand-units"
                      type="number"
                      value={annualDemand}
                      onChange={(e) => setAnnualDemand(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-ordering-cost-per-order" className="text-xs text-slate-700">Ordering Cost (per order)</label>
                    <input id="ars-calc-ordering-cost-per-order"
                      type="number"
                      value={orderingCost}
                      onChange={(e) => setOrderingCost(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-holding-cost-unit-yr" className="text-xs text-slate-700">Holding Cost (unit/yr)</label>
                    <input id="ars-calc-holding-cost-unit-yr"
                      type="number"
                      value={holdingCost}
                      onChange={(e) => setHoldingCost(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="ars-calc-lead-time-days" className="text-xs text-slate-700">Lead Time (days)</label>
                    <input id="ars-calc-lead-time-days"
                      type="number"
                      value={leadTimeDays}
                      onChange={(e) => setLeadTimeDays(Number(e.target.value))}
                      className="w-full bg-slate-50 border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Output Results (Right Panel) */}
        <div className="lg:col-span-7 space-y-3 lg:max-h-[70dvh] lg:overflow-y-auto overscroll-contain">

          {/* Results Summary Box */}
          <div className="min-w-0 [overflow-wrap:anywhere] bg-white border border-slate-200 rounded-xl p-3 shadow-sm space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="font-semibold text-slate-800 flex items-center gap-2">
                <Coins className="w-5 h-5 text-indigo-800" />
                Calculation Estimates
              </h3>

            </div>

            {/* TILE CALCULATOR RESULTS */}
            {subTab === 'tile' && priceReady && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Room Area (Gross / Tiled)</p>
                  <p className="text-xl font-bold text-slate-900">{rawRoomArea.toLocaleString('en-US')} sq.ft / {roomArea.toLocaleString('en-US')} sq.ft</p>
                  {tileDeductions > 0 && <p className="text-[10px] text-rose-800 font-medium">- {tileDeductions} sq.ft deduction applied</p>}
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Tile Area Size</p>
                  <p className="text-xl font-bold text-slate-900">{tileArea.toFixed(2)} sq.ft</p>
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Net Tiles Required</p>
                  <p className="text-xl font-bold text-slate-900">{netTiles} pieces</p>
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Waste Allocation ({tileWaste}%)</p>
                  <p className="text-xl font-bold text-amber-800">+{tileWasteQty} pieces</p>
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Adhesive / Thinset Bags</p>
                  <p className="text-lg font-bold text-slate-800">~{adhesiveBags} Bags (25kg)</p>
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Grout Powder</p>
                  <p className="text-lg font-bold text-slate-800">~{groutKg} kg</p>
                </div>
                <div className="md:col-span-2 p-3 bg-slate-50 rounded-lg border border-slate-200 flex items-center justify-between">
                  <div>
                    <p className="text-xs text-slate-600">Whole tiles left after waste allowance</p>
                    <p className="text-sm font-semibold text-slate-700">{remainingStock} tile pieces</p>
                  </div>
                  <span className="text-xs bg-slate-100 text-slate-600 px-2 py-1 rounded">Spare pieces</span>
                </div>
              </div>
            )}

            {/* CONCRETE CALCULATOR RESULTS */}
            {subTab === 'concrete' && (!concreteOK?<p role="alert">Check the slab dimensions.</p>:
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Wet Concrete Volume</p>
                  <p className="text-lg font-bold text-slate-800">{slabVolumeCft.toFixed(2)} cu.ft ({slabVolumeCum.toFixed(2)} m³)</p>
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Dry Volume (x1.54 shrink factor)</p>
                  <p className="text-lg font-bold text-slate-800">{dryVolumeCum.toFixed(2)} m³</p>
                </div>
                <div className="space-y-1 p-3 bg-indigo-500/5 rounded-lg border border-indigo-500/20 md:col-span-2">
                  <p className="text-xs text-indigo-800 font-semibold uppercase tracking-wider">Required Materials List</p>
                  <div className="mt-3 space-y-2">
                    <div className="flex justify-between border-b border-slate-200 pb-1 text-sm">
                      <span className="text-slate-700">1. Cement Bags (50kg)</span>
                      <span className="font-bold text-indigo-800">{cementBags} Bags</span>
                    </div>
                    <div className="flex justify-between border-b border-slate-200 pb-1 text-sm">
                      <span className="text-slate-700">2. Dry Fine Sand</span>
                      <span className="font-bold text-indigo-800">{sandVolumeCft} cu.ft</span>
                    </div>
                    <div className="flex justify-between pb-1 text-sm">
                      <span className="text-slate-700">3. Coarse Aggregate (Stone Gravel)</span>
                      <span className="font-bold text-indigo-800">{aggVolumeCft} cu.ft</span>
                    </div>
                  </div>
                </div>
                <div className="md:col-span-2 p-3.5 bg-amber-500/5 rounded-lg border border-amber-500/20 flex items-start gap-2.5">
                  <ShieldAlert className="w-5 h-5 text-amber-800 flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-amber-900 leading-relaxed">
                    <strong>Notice:</strong> Computations assume a standard concrete mix density. Actual yield may vary slightly depending on water content, sand moisture percentage, and aggregate porosity.
                  </p>
                </div>
              </div>
            )}

            {/* PAINT CALCULATOR RESULTS */}
            {subTab === 'paint' && (!paint?<p role="alert">Check the dimensions, coverage and whole counts. Openings cannot exceed the wall area.</p>:
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Total Wall Surface Area</p>
                  <p className="text-lg font-bold text-slate-800">{grossWallArea.toLocaleString('en-US')} sq.ft</p>
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Deductions (Doors & Windows)</p>
                  <p className="text-lg font-bold text-rose-800">-{doorArea + windowArea} sq.ft</p>
                </div>
                <div className="space-y-1 p-3 bg-slate-50 rounded-lg border border-slate-200">
                  <p className="text-xs text-slate-600">Net Painting Area ({paintCoats} Coats)</p>
                  <p className="text-lg font-bold text-slate-800">{totalPaintArea.toLocaleString('en-US')} sq.ft</p>
                </div>
                <div className="space-y-1 p-3 bg-indigo-500/5 rounded-lg border border-indigo-500/20">
                  <p className="text-xs text-indigo-800 font-semibold">Total Paint Required</p>
                  <p className="text-2xl font-black text-indigo-800">{paint?.liters} L</p>
                  <p className="text-[10px] text-slate-600 font-mono mt-1">or {paint?.gallons} whole US gallon(s)</p>
                </div>
              </div>
            )}

            {/* BRICKS, STEEL & TIMBER RESULTS */}
            {subTab === 'brick-steel-timber' && (
              <div className="space-y-4">
                {/* Bricks results */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Brick Masonry Estimate</h4>
                  {brickOK?
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-center">
                    <div className="p-2 bg-slate-50 rounded">
                      <p className="text-[10px] text-slate-600">Wall Volume</p>
                      <p className="text-sm font-bold">{wallVolumeCft.toFixed(1)} cft</p>
                    </div>
                    <div className="p-2 bg-slate-50 rounded">
                      <p className="text-[10px] text-slate-600">Bricks Required</p>
                      <p className="text-sm font-bold text-indigo-800">{bricksCount}</p>
                    </div>
                    <div className="p-2 bg-slate-50 rounded">
                      <p className="text-[10px] text-slate-600">Cement (Mortar)</p>
                      <p className="text-sm font-bold text-indigo-800">{brickCementBags} Bags</p>
                    </div>
                    <div className="p-2 bg-slate-50 rounded">
                      <p className="text-[10px] text-slate-600">Sand (Mortar)</p>
                      <p className="text-sm font-bold text-indigo-800">{brickSandCft} cft</p>
                    </div>
                  </div>:<p role="alert">Check the wall dimensions.</p>}
                </div>

                {/* Steel results */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Rebar Steel Weight Estimate</h4>
                  <div className="flex justify-between items-center bg-slate-50 p-3 rounded">
                    <div>
                      <p className="text-xs text-slate-600">Rod Diameter: <strong>{steelDiameter} mm</strong></p>
                      <p className="text-xs text-slate-600">Length: <strong>{steelLength} ft</strong> ({steelLengthMeters.toFixed(1)} m)</p>
                    </div>
                    <div className="text-right">
                      <p className="text-[10px] text-slate-600">Calculated Weight</p>
                      <p className="text-lg font-black text-indigo-800">{steelOK?steelWeightKg.toFixed(2)+' kg':'Check diameter and length'}</p>
                    </div>
                  </div>
                </div>

                {/* Timber results */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Timber Volume & Cost</h4>
                  {timberTotalCost!==null?
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 bg-slate-50 rounded">
                      <p className="text-[10px] text-slate-600">Volume / Unit</p>
                      <p className="text-xs font-bold">{singleTimberCft.toFixed(2)} cft</p>
                    </div>
                    <div className="p-2 bg-slate-50 rounded">
                      <p className="text-[10px] text-slate-600">Total Volume</p>
                      <p className="text-xs font-bold text-indigo-800">{totalTimberCft.toFixed(2)} cft</p>
                    </div>
                    <div className="p-2 bg-slate-50 rounded">
                      <p className="text-[10px] text-slate-600">Total Cost</p>
                      <p className="text-xs font-bold text-indigo-800">{taxConfig.currency} {timberTotalCost?.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</p>
                    </div>
                  </div>:<p role="alert">Check dimensions, whole quantity and price (up to two decimals).</p>}
                </div>
              </div>
            )}

            {/* BUSINESS CALCULATOR RESULTS */}
            {subTab === 'business' && (
              <div className="space-y-4">
                {/* Discount/VAT */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Tax and discount</h4>
                  {!bill?<p role="alert">Check the price. Discount and tax must be 0–100%, with up to two decimals.</p>:<>
                  <p className="text-sm capitalize">{discountKind} discount · Rs. {bill.discount.toFixed(2)}</p>
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="p-2 bg-slate-50 rounded">
                      <span className="text-slate-600 block">Taxable subtotal</span>
                      <strong className="text-slate-700">Rs.{bill.subtotal.toFixed(2)}</strong>
                    </div>
                    <div className="p-2 bg-slate-50 rounded">
                      <span className="text-slate-600 block">VAT Amount</span>
                      <strong className="text-slate-700">Rs.{bill.tax.toFixed(2)}</strong>
                    </div>
                    <div className="p-2 bg-slate-50 rounded">
                      <span className="text-slate-600 block">Total Due</span>
                      <strong className="text-indigo-800">Rs.{bill.total.toFixed(2)}</strong>
                    </div>
                  </div></>}
                </div>

                {/* Margins */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Profit Margins comparison</h4>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div className="p-3 bg-slate-50 rounded">
                      <span className="text-slate-600 block">Selling Price from Margin ({marginPct}%)</span>
                      {costFromMargin===null?<p role="alert">Use a margin from 0 to 99.99% and a valid cost.</p>:<><strong className="text-sm text-indigo-800">Rs.{costFromMargin.toFixed(2)}</strong>
                      <span className="text-[9px] text-slate-600 block mt-1">Profit: Rs.{sumMoney([costFromMargin,-costPrice]).toFixed(2)}</span></>}
                    </div>
                    <div className="p-3 bg-slate-50 rounded">
                      <span className="text-slate-600 block">Selling Price from Markup ({markupPct}%)</span>
                      {costFromMarkup===null?<p role="alert">Check cost and markup. Use up to two decimals.</p>:<><strong className="text-sm text-indigo-800">Rs.{costFromMarkup.toFixed(2)}</strong>
                      <span className="text-[9px] text-slate-600 block mt-1">Profit: Rs.{sumMoney([costFromMarkup,-costPrice]).toFixed(2)}</span></>}
                    </div>
                  </div>
                </div>

                {/* EOQ */}
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">Inventory optimization indices</h4>
                  {inventory?
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    <div className="p-2.5 bg-slate-50 rounded flex flex-wrap gap-2 justify-between items-center">
                      <div>
                        <span className="text-slate-600 block">Economic Order Quantity (EOQ)</span>
                        <span className="text-[9px] text-slate-600 font-mono">Replenishment optimization size</span>
                      </div>
                      <strong className="text-lg text-indigo-800 font-black">{inventory.eoq} Units</strong>
                    </div>
                    <div className="p-2.5 bg-slate-50 rounded flex flex-wrap gap-2 justify-between items-center">
                      <div>
                        <span className="text-slate-600 block">Suggested Reorder Level</span>
                        <span className="text-[9px] text-slate-600 font-mono">Includes {inventory.safety} units for 3 days of safety stock</span>
                      </div>
                      <strong className="text-lg text-indigo-800 font-black">{inventory.point} Units</strong>
                    </div>
                  </div>:<p role="alert">Enter whole demand and lead days, and a positive holding cost. Check cost precision and quantity limits.</p>}
                </div>
              </div>
            )}
          </div>



        </div>
      </div>
    </div>
  );
}
