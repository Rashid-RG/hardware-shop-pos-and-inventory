import {ProductProgress,ProductReview,packSteps,quickSteps,type ProductStep} from './ProductGuide';
import {missingWholesale,newProductPriceIssue,validPrice} from '../utils/productPricing';
import {useListState,WorkflowContext} from './WorkflowLinks';
import {SellingPriceTable,type PriceRow} from './SellingPriceTable';
import {parseRules,measures,measuredLabel,type Measure,type SaleRules} from '../utils/hardwareSales';
import {workSnapshot} from '../utils/workRecovery.mjs';
import {useResumeForm} from './WorkspaceResume';
import {useWorkCopy} from './WorkRecovery';
import React, { useState, useMemo, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { notify } from '../utils/notifications';
import { ConfirmationDialog, useConfirmationDialog } from './ConfirmationDialog';
import { EditorDialogFrame } from './EditorDialogFrame';
import { UnsavedEditorDialog, type UnsavedEditorDecision } from './UnsavedEditorDialog';
import {
  Check,
  Plus,
  Edit2,
  Trash2,
  Search,
  Filter,
  Package,
  MapPin,
  Barcode,
  HelpCircle,
  X,
  AlertTriangle,
  Layers,
  PlusCircle,
} from 'lucide-react';
import { Product, ProductVariant, Role } from '../types';
import { previewLegacyPackaging } from '../utils/legacyPackagingConversion';
import {boxBreakdown, unitCount, unitPlurals, fixedFactor, prescribedSize, validatePackagingSetup, newStockConfig, openingStock, packChoices, stockUnits, type PackDraft, type StockUnit} from '../utils/productPacks';
import { legacyTierIssues, validateSharedStock, type SharedStockUnits } from '../utils/unitConversion';
import { sanitizeImageSrc } from '../utils/sanitizeImageSrc';

interface ProductManagementViewProps {
  priceTarget?: {id:string;mode:string;shop:string};
  products: Product[];
  currentRole: Role;
  taxConfig?: { taxRate: number; storeName: string; currency: string; invoicePrefix: string; productCategories?: string[] };
  authToken: string;
  onAddProduct: (prodData: Omit<Product, 'id'>) => Promise<Product>;
  onEditProduct: (id: string, prodData: Partial<Product> & { reason?: string; user?: string; expectedStockQuantity?: number; expectedVariantStock?: {id:string;quantity:number}[]; }) => Promise<void>;
  onDeleteProduct: (id: string) => Promise<void>;
  canManageCategories?: boolean;
  onAddCategory: (categoryName: string) => Promise<void>;
}

export default function ProductManagementView({
  priceTarget,
  products,
  currentRole,
  taxConfig,
  authToken,
  onAddProduct,
  onEditProduct,
  onDeleteProduct,
  onAddCategory,
  canManageCategories=false,
}: ProductManagementViewProps) {
  const confirmation=useConfirmationDialog();
  const currencySymbol = 'Rs. ';
  const moneyValue=(value:number)=>value.toLocaleString('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
  const unitOptions = [...stockUnits, 'Liter', 'Milliliter', 'Kilogram', 'Gram', 'Meter', 'Feet', 'Roll', 'Bag', 'Pack', 'Set', 'Square Feet', 'Square Meter'];
  const defaultCategories = [
    'Adhesives & Sealants',
    'Abrasives',
    'Automotive & Lubricants',
    'Bath & Sanitaryware',
    'Cleaning Supplies',
    'Construction Materials',
    'Doors & Windows',
    'Plumbing',
    'Electrical',
    'Fasteners',
    'Flooring & Tiles',
    'Garden & Irrigation',
    'General Hardware',
    'Hand Tools',
    'Kitchen Hardware',
    'Ladders & Access Equipment',
    'Locks & Hinges',
    'Machinery & Equipment',
    'Measuring & Marking',
    'Tools',
    'Paints',
    'Power Tools',
    'Roofing & Gutters',
    'Safety Equipment',
    'Steel & Metal',
    'Storage & Shelving',
    'Timber & Boards',
    'Welding Supplies',
  ];

  const categoryAttributeTemplates: Array<{ match: string[]; fields: string[] }> = [
    {
      match: ['adhesive', 'sealant', 'silicone', 'glue', 'caulk', 'epoxy'],
      fields: ['Type', 'Base Material', 'Color', 'Pack Size', 'Cure Time', 'Application Surface'],
    },
    {
      match: ['abrasive', 'sandpaper', 'grinding', 'cutting disc', 'disc', 'wheel'],
      fields: ['Abrasive Type', 'Grit', 'Diameter', 'Thickness', 'Material Use', 'Pack Quantity'],
    },
    {
      match: ['automotive', 'lubricant', 'oil', 'grease', 'coolant'],
      fields: ['Fluid Type', 'Viscosity/Grade', 'Volume', 'Vehicle Use', 'Standard', 'Brand Series'],
    },
    {
      match: ['bath', 'sanitary', 'toilet', 'basin', 'shower', 'tap', 'faucet'],
      fields: ['Fixture Type', 'Material', 'Finish', 'Size', 'Mount Type', 'Water Rating'],
    },
    {
      match: ['cleaning', 'cleaner', 'mop', 'brush', 'detergent'],
      fields: ['Product Type', 'Volume/Size', 'Surface Use', 'Scent', 'Pack Quantity'],
    },
    {
      match: ['door', 'window', 'frame', 'glass'],
      fields: ['Item Type', 'Material', 'Size', 'Finish', 'Opening Direction', 'Glass/Panel Type'],
    },
    {
      match: ['fastener', 'nail', 'screw', 'bolt', 'nut', 'washer', 'anchor', 'rivet'],
      fields: ['Fastener Type', 'Size', 'Length', 'Thread Type', 'Material', 'Finish', 'Pack Quantity'],
    },
    {
      match: ['flooring', 'tile', 'tiles', 'granite', 'marble', 'vinyl'],
      fields: ['Material', 'Size', 'Finish', 'Color', 'Thickness', 'Coverage Area'],
    },
    {
      match: ['garden', 'irrigation', 'hose', 'sprinkler'],
      fields: ['Item Type', 'Size', 'Length', 'Material', 'Coverage', 'Connection Size'],
    },
    {
      match: ['general hardware', 'hardware'],
      fields: ['Item Type', 'Material', 'Size', 'Finish', 'Pack Quantity'],
    },
    {
      match: ['hand tool', 'hammer', 'spanner', 'wrench', 'pliers', 'saw', 'chisel', 'screwdriver'],
      fields: ['Tool Type', 'Size', 'Material', 'Handle Type', 'Duty Rating', 'Set Pieces'],
    },
    {
      match: ['kitchen'],
      fields: ['Item Type', 'Material', 'Finish', 'Size', 'Mount Type'],
    },
    {
      match: ['ladder', 'access equipment', 'scaffold'],
      fields: ['Equipment Type', 'Height', 'Load Capacity', 'Material', 'Steps/Sections', 'Safety Standard'],
    },
    {
      match: ['lock', 'hinge', 'hasp', 'latch', 'handle', 'knob'],
      fields: ['Hardware Type', 'Size', 'Material', 'Finish', 'Door Thickness', 'Key Type'],
    },
    {
      match: ['machinery', 'equipment', 'compressor', 'generator', 'pump', 'motor'],
      fields: ['Equipment Type', 'Power', 'Voltage', 'Capacity', 'Fuel/Power Source', 'Warranty'],
    },
    {
      match: ['measuring', 'marking', 'level', 'tape', 'laser'],
      fields: ['Tool Type', 'Measuring Range', 'Accuracy', 'Unit', 'Material'],
    },
    {
      match: ['paint', 'paints'],
      fields: ['Volume', 'Color', 'Finish', 'Base Type', 'Coverage'],
    },
    {
      match: ['power tool', 'drill', 'grinder', 'cutter', 'sander', 'blower'],
      fields: ['Tool Type', 'Power Source', 'Voltage', 'Wattage', 'Chuck/Disc Size', 'Speed', 'Warranty'],
    },
    {
      match: ['roofing', 'gutter', 'sheet', 'ceiling'],
      fields: ['Material', 'Profile', 'Length', 'Width', 'Thickness', 'Color/Coating'],
    },
    {
      match: ['safety', 'ppe', 'helmet', 'glove', 'goggle', 'mask', 'boot'],
      fields: ['PPE Type', 'Size', 'Material', 'Color', 'Certification', 'Standard'],
    },
    {
      match: ['steel', 'metal', 'iron', 'bar', 'rod', 'angle', 'pipe section'],
      fields: ['Metal Type', 'Profile', 'Size', 'Length', 'Thickness/Gauge', 'Grade'],
    },
    {
      match: ['storage', 'shelving', 'rack', 'cabinet', 'tool box'],
      fields: ['Storage Type', 'Material', 'Size', 'Load Capacity', 'Compartments'],
    },
    {
      match: ['timber', 'wood', 'board', 'plywood', 'mdf'],
      fields: ['Wood Type', 'Grade', 'Length', 'Width', 'Thickness', 'Treatment'],
    },
    {
      match: ['welding', 'electrode', 'solder', 'brazing'],
      fields: ['Welding Type', 'Diameter', 'Material', 'Current Range', 'Pack Weight', 'Standard'],
    },
    {
      match: ['electrical', 'light', 'lighting', 'wire', 'cable', 'switch', 'socket', 'breaker'],
      fields: ['Electrical Type', 'Wattage/Rating', 'Voltage', 'Current Rating', 'Color Temperature', 'Wire Size', 'IP Rating'],
    },
    {
      match: ['plumbing', 'pipe', 'valve', 'fitting'],
      fields: ['Plumbing Type', 'Diameter', 'Length', 'Material', 'Pressure Rating', 'Thread Type'],
    },
    {
      match: ['construction', 'cement', 'brick', 'block', 'sand', 'aggregate', 'concrete'],
      fields: ['Material Type', 'Grade', 'Size', 'Weight', 'Strength Class', 'Coverage/Yield'],
    },
    {
      match: ['tools', 'tool'],
      fields: ['Power Source', 'Model', 'Size', 'Material', 'Duty Rating'],
    },
  ];

  // Filters
  const [searchTerm, setSearchTerm] = useListState<string>('ProductManagementView/searchTerm','');
  const [categoryFilter, setCategoryFilter] = useListState<string>('ProductManagementView/categoryFilter','All');
  const [stockFilter, setStockFilter] = useListState<string>('ProductManagementView/stockFilter','All');
  const [locationFilter,setLocationFilter]=useListState<string>('ProductManagementView/locationFilter','');
  const [statusFilter,setStatusFilter]=useListState<string>('ProductManagementView/statusFilter','');
  const links=React.useContext(WorkflowContext);
  const catalogLocations=Array.from(new Set(products.map(p=>p.location?.trim()||'').filter(Boolean))).sort();
  const [pageSize, setPageSize] = useListState<number>('ProductManagementView/pageSize',25);
  const [catalogPage, setCatalogPage] = useState(1);
  const [showCatalogMetrics, setShowCatalogMetrics] = useState(false);
  const [expandedProduct, setExpandedProduct] = useState<string | null>(null);

  // Form Modal States
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [productTab,setProductTab]=useState<'quick'|'details'|'variants'>('quick');
  const [resumed,setResumed]=useState(false);
  const [guideStep,setGuideStep]=useState<ProductStep>('info');
  const guideBody=React.useRef<HTMLDivElement>(null);
  const [productValidation,setProductValidation]=useState('');
  const invalidProductField=React.useRef<HTMLElement|null>(null);
  const productTabs=[['quick','Quick entry'],['details','Details & specifications'],['variants','Variants']] as const;
  const revealInvalidProductField=(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(invalidProductField.current)return;
    const field=event.target;
    if(!(field instanceof HTMLInputElement||field instanceof HTMLSelectElement||field instanceof HTMLTextAreaElement))return;
    invalidProductField.current=field;
    const tab=field.closest('[data-product-tab]')?.getAttribute('data-product-tab');
    if(tab==='quick'||tab==='details'||tab==='variants')setProductTab(tab);
    const details=field.closest('details');
    if(details)details.open=true;
    field.setAttribute('aria-invalid','true');
    const label=field.getAttribute('aria-label')||field.labels?.[0]?.textContent?.trim()||field.getAttribute('placeholder')||'Product field';
    setProductValidation(label+' · '+field.validationMessage);
    requestAnimationFrame(()=>{invalidProductField.current=null;if(field.isConnected)field.focus();});
  };
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  // Form Fields
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [internalCode, setInternalCode] = useState('');
  const [brand, setBrand] = useState('');
  const [category, setCategory] = useState('');
  const [costPrice, setCostPrice] = useState(0);
  const [sellingPrice, setSellingPrice] = useState(0);
  const [quantity, setQuantity] = useState(0);
  const [reorderLevel, setReorderLevel] = useState(10);
  const [warranty, setWarranty] = useState('No Warranty');
  const [description, setDescription] = useState('');
  const [longDescription, setLongDescription] = useState('');
  const [status, setStatus] = useState<'Active' | 'Inactive'>('Active');
  const [location, setLocation] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [isCategorySubmitting, setIsCategorySubmitting] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitInFlight=React.useRef(false);
  const [editorSession,setEditorSession]=useState(0);
  const [draftBaseline,setDraftBaseline]=useState<string|null>(null);
  const [unsavedAction,setUnsavedAction]=useState<{discard:()=>void}|null>(null);
  // Show a clear warning before staff accidentally register the same item
  // under another automatically generated product code.
  const matchingProducts = name.trim().length >= 3
    ? products.filter((product) =>
        product.id !== editingProduct?.id
        && product.name.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase()
      ).slice(0, 3)
    : [];


  const [simpleProductAttributes, setSimpleProductAttributes] = useState<Record<string, string>>({});

  const setSimpleProductAttributeValue = (key: string, value: string) => {
    setSimpleProductAttributes((current) => ({ ...current, [key]: value }));
  };

  const authFetch = (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers || {});
    headers.set('Authorization', `Bearer ${authToken}`);
    return fetch(url, { ...init, headers });
  };

  const [newProductMultipleUnits,setNewProductMultipleUnits]=useState(false);
  const [baseUnit,setBaseUnit]=useState<StockUnit>('Piece');
  const [packs,setPacks]=useState<PackDraft[]>([]);
  const [saleRules,setSaleRules]=useState<SaleRules>({});
  const [newTierPrices,setNewTierPrices]=useState({pieceWholesale:'',pieceDealer:''});
  const updatePack=(label:StockUnit,change:Partial<PackDraft>)=>
    setPacks(old=>old.map(p=>p.label===label?{...p,...change}:p));
  const togglePack=(label:StockUnit)=>{
    const current=packs.find(p=>p.label===label);
    if(current){
      if(current.count||current.retail||current.wholesale||current.dealer){
        notify.warning('Clear the '+label+' opening stock and prices before removing it.');return;
      }
      setPacks(old=>old.filter(p=>p.label!==label));
    }else{
      setPacks(old=>[...old,{label,factor:fixedFactor(label),count:0,retail:'',wholesale:'',dealer:''}]);
    }
  };
  let newOpeningStock:number|null=null;
  if(newProductMultipleUnits)try{newOpeningStock=openingStock(baseUnit,quantity,packs);}catch{/* Inline validation below. */}
  const guided=!editingProduct;
  const simpleBox=newProductMultipleUnits&&baseUnit==='Piece'&&packs.length===1&&packs[0].label==='Box';
  const steps=variants.length||(packs.length&&!simpleBox)?packSteps:quickSteps;
  const boxSize=simpleBox?Number(packs[0].factor):0;
  const splitStock=simpleBox&&newOpeningStock!==null?boxBreakdown(newOpeningStock,boxSize):'';
  const step=steps.includes(guideStep)?guideStep:'info';
  const stepIndex=steps.indexOf(step);
  const lastStep=stepIndex===steps.length-1;
  const optional=guided&&productTab==='details';
  const showInfo=!guided||(!optional&&step==='info');
  const showStock=!guided||(!optional&&!variants.length&&(steps===quickSteps?step==='info':step==='stock'));
  const hasSpecifications=Object.values(simpleProductAttributes).some(v=>String(v).trim());
  const showPrices=!guided||step==='prices';
  const goTo=(next:ProductStep)=>{
    if(isSubmitting||isUploadingImage||submitInFlight.current)return;
    setProductValidation('');
    setGuideStep(next);
    setProductTab(next==='stock'&&variants.length?'variants':'quick');
  };
  useLayoutEffect(()=>{
    if(!guided||!isFormOpen||!guideBody.current)return;
    const body=guideBody.current;
    body.scrollTop=0;
    const frame=requestAnimationFrame(()=>{
      const current=body.querySelector<HTMLElement>('[data-product-tab]:not([hidden])');
      const focus=current?.querySelector<HTMLElement>('input:not([disabled]):not([type=hidden]),select:not([disabled])');
      if(focus?.getClientRects().length)focus.focus({preventScroll:true});
      else body.focus({preventScroll:true});
    });
    return ()=>cancelAnimationFrame(frame);
  },[step,productTab,isFormOpen,guided]);
  const [packagingProduct, setPackagingProduct] = useState<Product | null>(null);
  const [packaging, setPackaging] = useState<SharedStockUnits>({baseUnit:'Piece', units:[]});
  const [legacyUnitId,setLegacyUnitId]=useState('');
  const [historyLines,setHistoryLines]=useState<Array<{saleItemId:string;invoiceNumber:string;date:string;status:string;quantity:number;sellingPrice:number;originalUnit:string|null;variantId:string|null;hasSharedSnapshot:boolean}>|null>(null);
  const [historyUnits,setHistoryUnits]=useState<Record<string,string>>({});
  const historyComplete=historyLines!==null && historyLines.every(line=>!line.variantId&&!line.hasSharedSnapshot&&packaging.units.some(u=>u.id===historyUnits[line.saleItemId]));
  const [packagingBusy, setPackagingBusy] = useState(false);
  const [packagingEligibility,setPackagingEligibility]=useState<{eligible:boolean;reasons:string[];pilotEnabled:boolean}|null>(null);
  const [savedPackaging,setSavedPackaging]=useState('');
  const finishProductDraft=useWorkCopy('Product',isFormOpen,{name,sku,barcode,internalCode,brand,category,costPrice,sellingPrice,quantity,reorderLevel,warranty,description,longDescription,status,location,variants,simpleProductAttributes,newProductMultipleUnits,baseUnit,packs,newTierPrices,saleRules});
  const finishProductCategoryDraft=useWorkCopy('Product category',isCategoryModalOpen,{newCategoryName},d=>{
    if(!canManageCategories)return false;
    setIsCategoryModalOpen(true);
    setNewCategoryName(d.newCategoryName);
  });
  const finishProductPackagingDraft=useWorkCopy('Product packaging',!!packagingProduct,{packaging,legacyUnitId,id:packagingProduct?.id},d=>{
    if(!canModify||packagingBusy)return false;
    const item=products.find(x=>x.id===d.id);if(!item)return false;setPackagingProduct(item);
    setPackaging(d.packaging);setLegacyUnitId(d.legacyUnitId);
  });

  const canActivatePackaging=['Super Admin','Store Manager'].includes(currentRole);
  const openPackaging = async (product: Product) => {
    setPackagingBusy(true);
    setPackagingEligibility(null);setSavedPackaging('');setLegacyUnitId('');setHistoryLines(null);setHistoryUnits({});
    try {
      const response = await authFetch('/api/products/' + encodeURIComponent(product.id) + '/packaging-draft');
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to load selling units.');
      setSavedPackaging(product.sharedStockUnits ? JSON.stringify(product.sharedStockUnits) : body.configuration ? JSON.stringify(body.configuration) : '');
      setPackaging(product.sharedStockUnits || body.configuration || {baseUnit:'Piece',units:[{id:crypto.randomUUID(),label:'Piece',baseUnits:1,sellingPrice:product.sellingPrice}]});
      setPackagingProduct(product);
    } catch(error) { notify.error(error instanceof Error ? error.message : String(error)); }
    finally { setPackagingBusy(false); }
  };
  const changeDraftUnit = (label:string,index?:number) => {
    setLegacyUnitId('');
    setPackagingEligibility(null);
    setHistoryUnits({});
    setPackaging(old=>{
      const baseUnit=index===undefined?label:old.baseUnit;
      const units=old.units.map((unit,i)=>{
        const previous=prescribedSize(old.baseUnit,unit.label);
        const rename=index===undefined?unit.baseUnits===1&&(previous===1||!old.baseUnit.trim()):i===index;
        const name=rename?label:unit.label;
        const size=index===undefined&&rename?1:prescribedSize(baseUnit,name);
        return {...unit,label:name,baseUnits:size??(previous?0:unit.baseUnits)};
      });
      return {baseUnit,units};
    });
  };
  const savePackaging = async () => {
    if (!packagingProduct || packagingBusy || packagingProduct.sharedStockUnits) return;
    setPackagingBusy(true);
    try {
      validatePackagingSetup(packaging);
      const response = await authFetch('/api/products/' + encodeURIComponent(packagingProduct.id) + '/packaging-draft', {
        method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({configuration:packaging})
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Unable to save selling units.');
      finishProductPackagingDraft();notify.success('Packaging draft saved. Stock and billing remain unchanged.');
      setPackaging(body.configuration);setSavedPackaging(JSON.stringify(body.configuration));setPackagingEligibility(null);
    } catch(error) { notify.error(error instanceof Error ? error.message : String(error)); }
    finally { setPackagingBusy(false); }
  };

  const checkPackaging = async () => {
    if(!packagingProduct || packagingBusy || !canActivatePackaging)return;
    setPackagingBusy(true);setPackagingEligibility(null);setHistoryLines(null);setHistoryUnits({});
    try{const response=await authFetch('/api/products/'+encodeURIComponent(packagingProduct.id)+'/packaging-eligibility');const body=await response.json();if(!response.ok)throw Error(body.error);setPackagingEligibility(body);
      const historyResponse=await authFetch('/api/products/'+encodeURIComponent(packagingProduct.id)+'/packaging-history');
      const history=await historyResponse.json();
      if(!historyResponse.ok||!Array.isArray(history.lines))throw Error(history.error||'Unable to load historical invoices.');
      setHistoryLines(history.lines);
    }
    catch(error){notify.error(String(error));}finally{setPackagingBusy(false);}
  };
  const activateSavedPackaging = async () => {
    if(!packagingProduct || packagingBusy || !canActivatePackaging || !packagingEligibility?.eligible || !packagingEligibility.pilotEnabled || savedPackaging!==JSON.stringify(packaging))return;
    if(!await confirmation.ask({title:'Activate shared stock',message:'Stock will remain unchanged. Packaging factors cannot be edited after activation.',confirmLabel:'Activate shared stock',facts:[{label:'Product',value:packagingProduct.name},{label:'Base unit',value:packaging.baseUnit}]}))return;
    setPackagingBusy(true);
    try{const response=await authFetch('/api/products/'+encodeURIComponent(packagingProduct.id)+'/packaging-activate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true})});const body=await response.json();if(!response.ok)throw Error(body.error);finishProductPackagingDraft();notify.success('Shared stock activated. Reloading product data.');window.location.reload();}
    catch(error){notify.error(String(error));}finally{setPackagingBusy(false);setPackagingEligibility(null);}
  };

  const closePackaging=async()=>{
    if(packagingBusy||confirmation.request)return;
    if(packagingProduct?.sharedStockUnits&&savedPackaging!==JSON.stringify(packaging)&&
      !await confirmation.ask({title:'Discard price changes?',message:'Saved selling prices will stay the same.',confirmLabel:'Discard changes',destructive:true}))return;
    setPackagingProduct(null);
  };
  const saveActivePrices=async()=>{
    if(!packagingProduct?.sharedStockUnits || !canActivatePackaging || packagingBusy)return;
    setPackagingBusy(true);
    try{
      validateSharedStock(packaging);
      if(packaging.units.some(u=>u.sellingPrice<=0||u.sellingPrice>1e9||Math.round(u.sellingPrice*100)/100!==u.sellingPrice))
        throw Error('Check each retail price. Use positive amounts with up to two decimals.');
      const response=await authFetch('/api/products/'+encodeURIComponent(packagingProduct.id)+'/packaging-prices',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({expected:JSON.parse(savedPackaging),configuration:packaging})});
      const body=await response.json();if(!response.ok)throw Error(body.error||'Price update failed.');
      finishProductPackagingDraft();notify.success('Packaging prices updated. Reloading product data.');window.location.reload();
    }catch(error){notify.error(String(error));}finally{setPackagingBusy(false);}
  };

  const conversionPreview=useMemo(()=>{
    if(!packagingProduct || packagingProduct.sharedStockUnits || !legacyUnitId)return null;
    try{return {result:previewLegacyPackaging({quantity:packagingProduct.quantity,reorderLevel:packagingProduct.reorderLevel,costPrice:packagingProduct.costPrice,sellingPrice:packagingProduct.sellingPrice,legacyUnitId,configuration:packaging}),error:''};}
    catch(error){return {result:null,error:error instanceof Error?error.message:String(error)};}
  },[packagingProduct,legacyUnitId,packaging]);
  const conversionTierIssues=packagingProduct&&legacyUnitId?legacyTierIssues(packaging,legacyUnitId,Number(packagingProduct.wholesalePrice||0),Number(packagingProduct.dealerPrice||0)):[];
  const convertExistingPackaging=async()=>{
    const preview=conversionPreview?.result;
    if(!packagingProduct || packagingProduct.sharedStockUnits || packagingBusy || !canActivatePackaging || !packagingEligibility?.pilotEnabled || !preview?.eligible || conversionTierIssues.length || !historyComplete || savedPackaging!==JSON.stringify(packaging))return;
    if(!await confirmation.ask({title:'Confirm stock conversion',message:'Confirm the existing stock unit and inventory value are correct. This permanently changes the inventory unit. Historical invoice values are preserved.',confirmLabel:'Confirm conversion',facts:[
      {label:'Product',value:packagingProduct.name},
      {label:'Current stock',value:preview.oldQuantity+' '+preview.legacyUnit},
      {label:'Converted stock',value:preview.newQuantity+' '+preview.baseUnit},
      {label:'Inventory value before',value:currencySymbol+moneyValue(preview.valueBefore)},
      {label:'Inventory value after',value:currencySymbol+moneyValue(preview.valueAfter)},
      {label:'Historical invoices reviewed',value:String(historyLines?.length||0)+' / '+String(historyLines?.length||0)},
      ...(packagingProduct.wholesalePrice?[{label:'Preserved legacy wholesale rate',value:currencySymbol+moneyValue(packagingProduct.wholesalePrice)+' / '+preview.legacyUnit}]:[]),
      ...(packagingProduct.dealerPrice?[{label:'Preserved legacy dealer rate',value:currencySymbol+moneyValue(packagingProduct.dealerPrice)+' / '+preview.legacyUnit}]:[])
    ]}))return;
    setPackagingBusy(true);
    try{
      const expected={quantity:packagingProduct.quantity,reorderLevel:packagingProduct.reorderLevel,costPrice:packagingProduct.costPrice,sellingPrice:packagingProduct.sellingPrice,wholesalePrice:Number(packagingProduct.wholesalePrice||0),dealerPrice:Number(packagingProduct.dealerPrice||0)};
      const response=await authFetch('/api/products/'+encodeURIComponent(packagingProduct.id)+'/packaging-convert',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmed:true,legacyUnitId,expected,configuration:packaging,historicalUnits:historyLines?.map(line=>({saleItemId:line.saleItemId,unitId:historyUnits[line.saleItemId]}))})});
      const body=await response.json();
      if(!response.ok)throw Error(body.error||'Conversion failed.');
      finishProductPackagingDraft();notify.success('Inventory converted successfully. Reloading product data.');
      window.location.reload();
    }catch(error){notify.error(error instanceof Error?error.message:String(error));}
    finally{setPackagingBusy(false);setPackagingEligibility(null);}
  };
  const categories = Array.from(
    new Set([
      ...defaultCategories,
      ...((taxConfig?.productCategories || []).map((categoryName) => categoryName.trim()).filter(Boolean)),
      ...products.map((product) => product.category.trim()).filter(Boolean),
    ])
  ).sort((left, right) => left.localeCompare(right));

  const uniqueBrands = useMemo(() => {
    return Array.from(
      new Set(products.map((p) => (p.brand||'').trim()).filter(Boolean))
    ).sort((left, right) => left.localeCompare(right));
  }, [products]);

  const showWarranty = useMemo(() => {
    const normalized = String(category || '').toLowerCase().trim();
    if (!normalized) return false;
    return ['tool', 'power', 'machinery', 'equipment', 'generator', 'pump', 'electrical', 'electronic', 'breaker', 'drill', 'grinder', 'saw'].some(kw => normalized.includes(kw));
  }, [category]);

  const getCategoryDetailFields = (categoryName: string) => {
    const normalizedCategory = String(categoryName || '').toLowerCase().trim();
    if (!normalizedCategory) {
      return [] as string[];
    }

    const matchedTemplate = categoryAttributeTemplates.find((template) =>
      template.match.some((keyword) => normalizedCategory.includes(keyword))
    );

    return matchedTemplate ? matchedTemplate.fields : [];
  };

  const pickRelatedAttributes = (attributes: Record<string, string> | undefined, detailFields: string[]) => {
    if (detailFields.length === 0) {
      return attributes || {};
    }

    return Object.fromEntries(
      detailFields
        .map((fieldKey) => [fieldKey, String((attributes || {})[fieldKey] || '')])
        .filter(([, value]) => value.trim().length > 0)
    );
  };

  const handleCategoryChange = (nextCategory: string) => {
    const detailFields = getCategoryDetailFields(nextCategory);
    setCategory(nextCategory);
    setSimpleProductAttributes((current) => pickRelatedAttributes(current, detailFields));
    setVariants((current) =>
      current.map((variant) => ({
        ...variant,
        attributes: pickRelatedAttributes(variant.attributes, detailFields),
      }))
    );
  };

  const createVariantDraft = (partial?: Partial<ProductVariant>): ProductVariant => ({
    id: partial?.id || `var-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: partial?.name ?? 'Default Variant',
    unit: partial?.unit || 'Piece',
    sku: partial?.sku || '',
    barcode: partial?.barcode || '',
    qrCode: partial?.qrCode,
    costPrice: Number(partial?.costPrice || 0),
    sellingPrice: Number(partial?.sellingPrice || 0),
    wholesalePrice: Number(partial?.wholesalePrice || 0),
    dealerPrice: Number(partial?.dealerPrice || 0),
    quantity: Number(partial?.quantity || 0),
    reorderLevel: Number(partial?.reorderLevel || 10),
    weight: partial?.weight != null ? Number(partial.weight) : undefined,
    attributes: partial?.attributes || {},
  });

  const hasSyntheticSingleVariant = (product: Product) => {
    if (!Array.isArray(product.variants) || product.variants.length !== 1) {
      return false;
    }

    const [variant] = product.variants;
    return variant.name==='Default Variant' && variant.sku === product.sku && variant.barcode === product.barcode;
  };

  const updateVariant = (index: number, patch: Partial<ProductVariant>) => {
    setVariants((current) => current.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const addVariant = () => {
    let suffix=variants.length+1;
    while(variants.some(v=>v.sku===(sku||'SKU')+'-V'+suffix||v.barcode===(barcode||'100000000000')+suffix))suffix++;
    setVariants((current) => [
      ...current,
      createVariantDraft({
        name: guided?'':`${name || 'Product'} Variant ${suffix}`,
        sku: `${sku || 'SKU'}-V${suffix}`,
        barcode: `${barcode || '100000000000'}${suffix}`,
      }),
    ]);
  };

  const removeVariant = (index: number) => {
    if(guided&&variants.length===1)goTo('info');
    setVariants((current) => current.filter((_, idx) => idx !== index));
  };

  const addVariantAttribute = (index: number) => {
    setVariants((current) => current.map((item, idx) => {
      if (idx !== index) {
        return item;
      }
      const nextAttributes: Record<string, string> = { ...(item.attributes || {}) };
      let key = 'Attribute';
      let counter = 1;
      while (Object.prototype.hasOwnProperty.call(nextAttributes, key)) {
        counter += 1;
        key = `Attribute ${counter}`;
      }
      nextAttributes[key] = '';
      return { ...item, attributes: nextAttributes };
    }));
  };

  const updateVariantAttribute = (index: number, oldKey: string, newKey: string, value: string) => {
    setVariants((current) => current.map((item, idx) => {
      if (idx !== index) {
        return item;
      }
      const attributes = { ...(item.attributes || {}) };
      delete attributes[oldKey];
      const normalizedKey = newKey.trim() || oldKey;
      attributes[normalizedKey] = value;
      return { ...item, attributes };
    }));
  };

  const setCategoryAttributeValue = (index: number, key: string, value: string) => {
    setVariants((current) => current.map((item, idx) => {
      if (idx !== index) {
        return item;
      }
      const attributes = { ...(item.attributes || {}) };
      attributes[key] = value;
      return { ...item, attributes };
    }));
  };

  const removeVariantAttribute = (index: number, key: string) => {
    setVariants((current) => current.map((item, idx) => {
      if (idx !== index) {
        return item;
      }
      const attributes = { ...(item.attributes || {}) };
      delete attributes[key];
      return { ...item, attributes };
    }));
  };

  // Capture initialized form values, including generated codes and hidden
  // sections, after React commits a new editor session. Tab navigation alone
  // is not a change; removing variants or photos is.
  const editorSnapshot=JSON.stringify({name,sku,barcode,internalCode,brand,category,costPrice,sellingPrice,quantity,reorderLevel,warranty,description,longDescription,status,location,imageUrl,variants,simpleProductAttributes,newProductMultipleUnits,baseUnit,packs,newTierPrices,saleRules});
  useLayoutEffect(()=>{
    if(isFormOpen)setDraftBaseline(editorSnapshot);
  },[editorSession,isFormOpen]);
  const editorDirty=isFormOpen&&draftBaseline!==null&&(resumed||draftBaseline!==editorSnapshot);
  const editorBlocked=isSubmitting||submitInFlight.current||isUploadingImage||isCategoryModalOpen||!!packagingProduct||packagingBusy||!!confirmation.request;
  const requestEditorExit=(discard:()=>void)=>{
    if(editorBlocked||unsavedAction)return;
    if(editorDirty){setUnsavedAction({discard});return;}
    discard();
  };
  const requestCloseEditor=()=>requestEditorExit(()=>setIsFormOpen(false));
  const settleUnsavedEditor=(choice:UnsavedEditorDecision)=>{
    if(!unsavedAction)return;
    const action=unsavedAction;
    setUnsavedAction(null);
    if(choice==='stay'||editorBlocked)return;
    if(choice==='discard'){action.discard();return;}
    // Run the existing form's native constraints and existing submit handler.
    // A failed validation or save leaves the editor and draft intact.
    requestAnimationFrame(()=>{
      const form=document.getElementById('ars-product-editor');
      if(form instanceof HTMLFormElement&&!submitInFlight.current)form.requestSubmit();
    });
  };
  useEffect(()=>{
    if(!isFormOpen||unsavedAction||editorBlocked)return;
    const keydown=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!event.defaultPrevented){
        const target=event.target;
        if(target instanceof HTMLElement&&target.closest('dialog[open]'))return;
        event.preventDefault();requestCloseEditor();
      }
    };
    document.addEventListener('keydown',keydown);
    return ()=>document.removeEventListener('keydown',keydown);
  });
  // Open form for adding
  const handleOpenAdd = () => {
    setEditorSession(old=>old+1);setDraftBaseline(null);setResumed(false);
    setGuideStep('info');setEditingProduct(null);setSaleRules({});
    setNewProductMultipleUnits(false);setBaseUnit('Piece');setPacks([]);setNewTierPrices({pieceWholesale:'',pieceDealer:''});
    setProductTab('quick');setProductValidation('');
    const generatedCode = 'ARS-' + crypto.randomUUID().slice(0, 12).toUpperCase();
    setName('');
    setSku(generatedCode);
    // Internal scan code only; never fabricate a manufacturer's EAN barcode.
    setBarcode(generatedCode);
    setInternalCode('');
    setBrand('');
    setCategory('');
    setCostPrice(0);
    setSellingPrice(0);
    setQuantity(0);
    setReorderLevel(15);
    setWarranty('No Warranty');
    setDescription('');
    setLongDescription('');
    setStatus('Active');
    setLocation('Aisle 1, Level 1');
    setImageUrl('');
    setSimpleProductAttributes({});
    // Ordinary hardware products do not need a synthetic variant.
    // Only real size/colour/pack variants should override base price and stock.
    setVariants([]);
    setIsFormOpen(true);
  };

  // Open form for editing
  const handleOpenEdit = (p: Product) => {
    setEditorSession(old=>old+1);setDraftBaseline(null);setResumed(false);
    setEditingProduct(p);setSaleRules(p.saleRules||{});
    setNewProductMultipleUnits(false);setBaseUnit('Piece');setPacks([]);setNewTierPrices({pieceWholesale:'',pieceDealer:''});
    setProductTab('quick');setProductValidation('');
    setName(p.name);
    setSku(p.sku);
    setBarcode(p.barcode);
    setInternalCode(p.internalCode || '');
    setBrand(p.brand);
    setCategory(p.category);
    setCostPrice(p.costPrice);
    setSellingPrice(p.sellingPrice);
    setNewTierPrices({pieceWholesale:String(p.wholesalePrice||''),pieceDealer:String(p.dealerPrice||'')});
    setQuantity(p.quantity);
    setReorderLevel(p.reorderLevel);
    setWarranty(p.warranty);
    setDescription(p.description);
    setLongDescription(p.longDescription || '');
    setStatus(p.status || 'Active');
    setLocation(p.location || '');
    setImageUrl(sanitizeImageSrc(p.imageUrl) || '');

    const isSynthetic = hasSyntheticSingleVariant(p);
    if (isSynthetic && p.variants?.[0]) {
      setSimpleProductAttributes(p.variants[0].attributes || {});
    } else {
      setSimpleProductAttributes({});
    }

    setVariants(
      Array.isArray(p.variants) && p.variants.length > 0 && !isSynthetic
        ? p.variants.map((item) => createVariantDraft(item))
        : []
    );
    setIsFormOpen(true);
  };

  const handleImageUpload = async (file: File) => {
    setIsUploadingImage(true);
    try {
      const formData = new FormData();
      formData.append('image', file);
      const res = await authFetch('/api/uploads/product-image', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Image upload failed');
      }

      setImageUrl(sanitizeImageSrc(data.imageUrl) || '');
    } catch (err: any) {
      notify.warning(err.message || 'Failed to upload image');
    } finally {
      setIsUploadingImage(false);
    }
  };

  // Submit product Form
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if(isSubmitting||submitInFlight.current||isUploadingImage||unsavedAction)return;
    if(optional){goTo('info');return;}
    if(guided){
      if(!name.trim()||!category.trim()||!sku.trim()||!barcode.trim()){
        goTo('info');setProductValidation('Enter a category, product name, product code and barcode.');return;
      }
      try{parseRules(saleRules);}catch(error){goTo('info');setProductValidation((error as Error).message);return;}
      if(saleRules.measure&&hasSpecifications){
        goTo('info');setProductValidation('For a measured item, clear category specifications in More product options.');return;
      }
      if(newProductMultipleUnits&&(!canActivatePackaging||status==='Inactive'||variants.length||hasSpecifications)){
        goTo('info');setProductValidation('Use an active product without separate variants or extra attributes for shared stock.');return;
      }
      if(step!=='info'||steps===quickSteps){
        if(newProductMultipleUnits&&newOpeningStock===null){
          goTo(steps===quickSteps?'info':'stock');setProductValidation('Check the pack sizes and opening quantities.');return;
        }
        if(variants.some(v=>!v.name.trim()||!v.sku.trim()||!v.barcode.trim())){
          goTo('stock');setProductValidation('Enter a name, code and barcode for every variant.');return;
        }
        for(const key of ['sku','barcode'] as const){
          if(new Set(variants.map(v=>v[key].trim().toLowerCase())).size!==variants.length){
            goTo('stock');setProductValidation('Give each variant a different '+key.toUpperCase()+'.');return;
          }
        }
      }
      if(step==='prices'||step==='review'){
        const issue=newProductPriceIssue({sellingPrice,variants:priceRows.map(row=>({
          name:row.label,wholesalePrice:Number(row.prices[1]),sellingPrice:Number(row.prices[0]),dealerPrice:Number(row.prices[2])
        }))});
        if(issue){goTo('prices');setProductValidation(issue);return;}
      }
      if(!lastStep){goTo(steps[stepIndex+1]);return;}
    }
    const finalCategory = category.trim();
    if (!name.trim() || !sku.trim() || !barcode.trim()) {
      notify.warning('Enter a product name, product code and barcode. New product codes are filled in automatically.');
      return;
    }
    if (!finalCategory) {
      notify.warning('Please choose or enter a category.');
      return;
    }

    const cleanedVariants = variants
      .map((variant) => ({
        ...variant,
        name: String(variant.name || '').trim(),
        unit: String(variant.unit || '').trim() || 'Piece',
        sku: String(variant.sku || '').trim(),
        barcode: String(variant.barcode || '').trim(),
        attributes: Object.fromEntries(
          Object.entries(variant.attributes || {})
            .map(([key, value]) => [String(key || '').trim(), String(value || '').trim()])
            .filter(([key, value]) => key.length > 0 && value.length > 0)
        ),
      }))
      .filter((variant) => variant.name && variant.sku && variant.barcode);

    if(cleanedVariants.length!==variants.length){
      setProductTab('variants');
      notify.warning('Complete each variant name, SKU and barcode, or remove the unused row.');return;
    }
    const hasVariants = cleanedVariants.length > 0;
    const cleanedSimpleAttributes=Object.fromEntries(Object.entries(simpleProductAttributes as Record<string,string>).filter(([,value])=>typeof value==='string'&&value.trim().length>0));
    const hasSimpleAttributes = Object.keys(cleanedSimpleAttributes).length > 0;
    const existingSynthetic=editingProduct&&hasSyntheticSingleVariant(editingProduct)?editingProduct.variants?.[0]:undefined;

    const primaryVariant = cleanedVariants[0];
    const totalVariantQty = hasVariants
      ? cleanedVariants.reduce((sum, variant) => sum + (Number(variant.quantity) || 0), 0)
      : Number(quantity || 0);

    let newSharedStock:SharedStockUnits|undefined;
    if(!editingProduct && newProductMultipleUnits){
      if(!canActivatePackaging || variants.length || hasVariants || hasSimpleAttributes || status==='Inactive'){
        notify.warning('An authorized manager must register an active shared-stock product without independent variants.');return;
      }
      if(newOpeningStock===null){notify.warning('Check pack sizes and opening quantities.');return;}
      try{
        newSharedStock=newStockConfig(baseUnit,sellingPrice,newTierPrices.pieceWholesale,newTierPrices.pieceDealer,packs);
      }catch(error){notify.warning(String(error));return;}
    }
    if(!editingProduct&&(!hasVariants?sellingPrice<=0:cleanedVariants.some(v=>v.sellingPrice<=0))){
      notify.warning('A positive retail price is required for every new product and variant.');return;
    }
    const simplePrices=!hasVariants&&!editingProduct?.sharedStockUnits&&!newSharedStock
      ? {wholesalePrice:Number(newTierPrices.pieceWholesale),dealerPrice:Number(newTierPrices.pieceDealer)}:undefined;
    if(simplePrices&&Object.values(simplePrices).some(v=>!Number.isFinite(v)||v<0||v>1e9||Math.round(v*100)/100!==v)){
      notify.warning('Check optional prices. Use positive amounts with up to two decimals, or leave a price blank.');return;
    }
    const finalVariants = hasVariants 
      ? cleanedVariants 
      : (hasSimpleAttributes || existingSynthetic
          ? [
              createVariantDraft({
                ...existingSynthetic,
                name: existingSynthetic?.name || 'Default Variant',
                unit: existingSynthetic?.unit || 'Piece',
                sku: sku,
                barcode: barcode,
                costPrice: Number(costPrice),
                sellingPrice: Number(sellingPrice),
                wholesalePrice: simplePrices?.wholesalePrice??Number(editingProduct?.wholesalePrice || 0),
                dealerPrice: simplePrices?.dealerPrice??Number(editingProduct?.dealerPrice || 0),
                quantity: Number(quantity),
                reorderLevel: Number(reorderLevel),
                attributes: cleanedSimpleAttributes,
              })
            ]
          : (editingProduct ? [] : undefined));

    try{parseRules(saleRules);}catch(error){notify.warning((error as Error).message);return;}
    if(saleRules.measure&&(newSharedStock||finalVariants?.length)){
      notify.warning('Measured stock uses one base unit. Use a separate SKU for each size.');return;
    }
    const payload = {
      saleRules:parseRules(saleRules)??null,
      name,
      sku: primaryVariant?.sku || sku,
      barcode: primaryVariant?.barcode || barcode,
      internalCode: internalCode.trim() ? internalCode.trim().toUpperCase() : undefined,
      brand,
      category: finalCategory,
      costPrice: Number(primaryVariant?.costPrice ?? costPrice),
      sellingPrice: Number(primaryVariant?.sellingPrice ?? sellingPrice),
      wholesalePrice: Number(primaryVariant?.wholesalePrice ?? editingProduct?.wholesalePrice ?? 0),
      dealerPrice: Number(primaryVariant?.dealerPrice ?? editingProduct?.dealerPrice ?? 0),
      ...simplePrices,
      quantity: newSharedStock ? newOpeningStock! : totalVariantQty,
      ...(newSharedStock?{sharedStockUnits:newSharedStock}:{}),
      reorderLevel: Number(primaryVariant?.reorderLevel ?? reorderLevel),
      warranty,
      description,
      longDescription,
      status,
      location,
      imageUrl,
      variants: finalVariants,
    };

    submitInFlight.current=true;
    setIsSubmitting(true);
    try {
      if (editingProduct) {
        await onEditProduct(editingProduct.id, { ...payload, expectedStockQuantity:editingProduct.quantity, expectedVariantStock:(editingProduct.variants||[]).map(v=>({id:v.id,quantity:v.quantity})), reason: 'Modified catalog specifications' });
      } else {
        await onAddProduct(payload);
      }
      finishProductDraft();notify.success(editingProduct ? 'Product updated successfully.' : 'Product saved and ready for billing.');
      setIsFormOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      notify.error(message.includes('already used') ? message : 'Could not save product. ' + message);
    } finally {
      submitInFlight.current=false;
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string, label: string) => {
    const isSuper = currentRole === 'Super Admin';
    if (!isSuper) {
      notify.error('Permission Denied: Only Super Admin role holds authorities to erase catalog entries.');
      return;
    }

    if (await confirmation.ask({title:'Remove product from catalogue',message:'This archives the product so it cannot be selected for new sales. Existing invoice and stock history remain protected.',confirmLabel:'Archive product',destructive:true,facts:[{label:'Product',value:label}]})) {
      try {
        await onDeleteProduct(id);
      } catch (err) {
        notify.error('Failed to delete product: ' + err);
      }
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if(!canManageCategories)return;
    const normalized = newCategoryName.trim();
    if (!normalized) {
      notify.warning('Please enter a category name.');
      return;
    }
    if (categories.some((existing) => existing.toLowerCase() === normalized.toLowerCase())) {
      notify.error('That category already exists.');
      return;
    }

    setIsCategorySubmitting(true);
    try {
      await onAddCategory(normalized);
      finishProductCategoryDraft();setNewCategoryName('');
      handleCategoryChange(normalized);
      setIsCategoryModalOpen(false);
    } catch (err) {
      notify.error('Failed to add category: ' + err);
    } finally {
      setIsCategorySubmitting(false);
    }
  };

  // Filter checklist
  const filtered = products.filter((p) => {
    const variantSearchBlob = (p.variants || [])
      .map((variant) => {
        const attrs = Object.entries(variant.attributes || {}).map(([key, value]) => `${key}:${value}`).join(' ');
        return [variant.name, variant.sku, variant.barcode, attrs].join(' ');
      })
      .join(' ')
      .toLowerCase();
    const matchesSearch =
      p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.sku.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.barcode||'').toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.internalCode || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
      [p.brand,p.location,p.category].some(v=>String(v||'').toLowerCase().includes(searchTerm.toLowerCase())) ||
      variantSearchBlob.includes(searchTerm.toLowerCase());
    const matchesCat = categoryFilter === 'All' || p.category === categoryFilter;
    const matchesStock = stockFilter === 'All' || (stockFilter === 'Low' && p.quantity > 0 && p.quantity <= p.reorderLevel) || (stockFilter === 'Out' && p.quantity <= 0) || (stockFilter === 'Available' && p.quantity > p.reorderLevel) || (stockFilter === 'No photo' && !sanitizeImageSrc(p.imageUrl));
    return matchesSearch && matchesCat && matchesStock && (!locationFilter||(p.location?.trim()||'')===locationFilter) && (!statusFilter||(p.status||'Active')===statusFilter);
  });

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(catalogPage, pageCount);
  const visibleProducts = filtered.slice((currentPage-1)*pageSize,currentPage*pageSize);
  useEffect(() => { setCatalogPage(1); setExpandedProduct(null); }, [searchTerm, categoryFilter, stockFilter, pageSize, locationFilter, statusFilter]);
  // Access flags
  const canModify = ['Super Admin', 'Store Manager', 'Inventory Staff'].includes(currentRole);

  // A new product can resume without trusting an old stock baseline. Never
  // turn an existing product edit into a new product or restore local files.
  useResumeForm(isFormOpen?{original:editingProduct,name,sku,barcode,internalCode,brand,category,costPrice,sellingPrice,quantity,reorderLevel,warranty,description,longDescription,status,location,variants,simpleProductAttributes,newProductMultipleUnits,baseUnit,packs,newTierPrices,saleRules,productTab,guideStep:step,hasNewPhoto:!!imageUrl&&imageUrl!==editingProduct?.imageUrl}:null,saved=>{
    if(!canModify)return;
    if(saved.original){
      const item=products.find(p=>p.id===saved.original?.id);
      if(!item||workSnapshot(item)!==workSnapshot(saved.original))return;
      handleOpenEdit(item);
    }else if(products.some(p=>p.sku&&p.sku===saved.sku)){
      notify.warning('This product code already exists. Check the catalog before continuing.');return;
    }else handleOpenAdd();
    setResumed(true);
    if(saved.hasNewPhoto)notify.warning('Product draft restored. Please select the photo again before saving.');
    setName(saved.name);setSku(saved.sku);setBarcode(saved.barcode);
    setInternalCode(saved.internalCode);setBrand(saved.brand);setCategory(saved.category);
    setCostPrice(saved.costPrice);setSellingPrice(saved.sellingPrice);setQuantity(saved.quantity);
    setReorderLevel(saved.reorderLevel);setWarranty(saved.warranty);setDescription(saved.description);
    setLongDescription(saved.longDescription);setStatus(saved.status);setLocation(saved.location);
    setVariants(saved.variants);setSimpleProductAttributes(saved.simpleProductAttributes);setNewProductMultipleUnits(saved.newProductMultipleUnits);
    // Earlier unfinished product forms stored a single Box row with Piece as the base.
    const legacy=saved as typeof saved & {newBoxFactor:string;newBoxPrice:string;newBoxCount:number;newTierPrices:{boxWholesale:string;boxDealer:string}};
    setBaseUnit(saved.baseUnit??'Piece');
    setPacks(saved.packs??(saved.newProductMultipleUnits?[{
      label:'Box',factor:legacy.newBoxFactor,count:legacy.newBoxCount,retail:legacy.newBoxPrice,
      wholesale:legacy.newTierPrices.boxWholesale,dealer:legacy.newTierPrices.boxDealer
    }]:[]));
    setNewTierPrices(saved.newTierPrices);setSaleRules(saved.saleRules||{});
    if(saved.original)setProductTab(saved.productTab);
    else {
      const singleBox=saved.baseUnit==='Piece'&&saved.packs?.length===1&&saved.packs[0].label==='Box';
      const restoredSteps=saved.variants.length||(saved.packs?.length&&!singleBox)?packSteps:quickSteps;
      const restored=saved.hasNewPhoto?'info':restoredSteps.includes(saved.guideStep)?saved.guideStep:'info';
      setGuideStep(restored);
      setProductTab(saved.productTab==='details'?'details':restored==='stock'&&saved.variants.length?'variants':'quick');
    }
  },isSubmitting||isUploadingImage);
  // Consume a same-shop billing shortcut once. A resumed editor takes priority.
  const handledPrice=React.useRef(false);
  const focusPrice=React.useRef('');
  useEffect(()=>{
    if(!priceTarget||handledPrice.current||!canActivatePackaging)return;
    handledPrice.current=true;
    if(isFormOpen||packagingProduct||isCategoryModalOpen)return;
    const item=products.find(p=>p.id===priceTarget.id&&p.shopId===priceTarget.shop);
    if(!item){notify.warning('Product unavailable. Refresh the catalog.');return;}
    focusPrice.current=priceTarget.mode;
    if(item.sharedStockUnits)void openPackaging(item);
    else {
      handleOpenEdit(item);
      if(item.variants?.length&&!hasSyntheticSingleVariant(item))setProductTab('variants');
    }
  },[priceTarget]);
  useEffect(()=>{
    if(!focusPrice.current||(!isFormOpen&&!packagingProduct))return;
    const frame=requestAnimationFrame(()=>{
      const fields=Array.from(document.querySelectorAll<HTMLInputElement>('.ars-price-table input[data-price]'))
        .filter(el=>el.dataset.price===focusPrice.current&&el.getClientRects().length);
      const target=fields.find(el=>!el.value)||fields[0];
      target?.focus();target?.scrollIntoView({block:'center'});focusPrice.current='';
    });
    return ()=>cancelAnimationFrame(frame);
  },[isFormOpen,packagingProduct,productTab]);

  const newPrices:PriceRow[]=[{
    id:'base',baseUnits:1,label:newProductMultipleUnits?baseUnit:saleRules.measure?measures[saleRules.measure].base:'Unit',
    cost:costPrice,prices:[sellingPrice||'',newTierPrices.pieceWholesale,newTierPrices.pieceDealer],
    change:(i,value)=>i===0?setSellingPrice(Number(value)):setNewTierPrices(old=>({...old,[i===1?'pieceWholesale':'pieceDealer']:value}))
  }];
  if(newProductMultipleUnits)for(const pack of packs)newPrices.push({
    id:pack.label,label:pack.label,baseUnits:Number(pack.factor),
    cost:Number(pack.factor)>1?costPrice*Number(pack.factor):null,
    prices:[pack.retail,pack.wholesale,pack.dealer],
    change:(i,value)=>updatePack(pack.label,{[['retail','wholesale','dealer'][i]]:value})
  });
  const priceRows:PriceRow[]=variants.length?variants.map((variant,index)=>({
    id:variant.id,label:variant.name||variant.unit||'Variant',cost:variant.costPrice,
    prices:[variant.sellingPrice||'',variant.wholesalePrice||'',variant.dealerPrice||''],
    change:(i,value)=>updateVariant(index,{[['sellingPrice','wholesalePrice','dealerPrice'][i]]:Number(value)})
  })):newPrices;
  const unitRows=(config:SharedStockUnits,baseCost:number,editable:boolean):PriceRow[]=>config.units.map((unit,index)=>({
    id:unit.id,label:unit.label,baseUnits:unit.baseUnits,cost:baseCost*unit.baseUnits,
    prices:[unit.sellingPrice||'',unit.wholesalePrice??'',unit.dealerPrice??''],
    change:editable?(i,value)=>setPackaging(old=>({...old,units:old.units.map((u,j)=>j!==index?u:{
      ...u,[['sellingPrice','wholesalePrice','dealerPrice'][i]]:i&&value===''?undefined:Number(value)
    })})):undefined
  }));
  const stockLabel=variants.length?variants.length+' variant'+(variants.length===1?'':'s'):
    newProductMultipleUnits?newOpeningStock===null?'Check packs':unitCount(newOpeningStock,baseUnit)+
      (splitStock?(newOpeningStock>=boxSize?' · '+splitStock:'')+' · '+boxSize+' per box':''):
    unitCount(quantity,saleRules.measure?measures[saleRules.measure].base:quantity===1?'unit':'units');
  const shownQuantity=newProductMultipleUnits?newOpeningStock:quantity;
  const showLowStock=!variants.length && (editingProduct||editorDirty) && shownQuantity!==null && shownQuantity<=reorderLevel;
  const catalogModalOpen = isFormOpen || !!packagingProduct || !!confirmation.request || (isCategoryModalOpen && canManageCategories);
  useEffect(() => {
    if (!catalogModalOpen) return;
    const bodyOverflow = document.body.style.overflow;
    const rootOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = rootOverflow;
    };
  }, [catalogModalOpen]);

  return (
    <div className="space-y-3 min-w-0 max-w-full">
      {/* Control Filters Toolbar */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 space-y-3 [&_select]:max-w-full [&_button]:whitespace-normal">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-sm font-semibold text-slate-900">Product catalogue</h3><p className="text-xs text-slate-600">{filtered.length} matching products · Set prices and selling units here. Use Stock Management for adjustments.</p></div><div className="flex flex-wrap items-center gap-2">
          {canModify && <button id="btn-add-product" type="button" onClick={handleOpenAdd} className="flex items-center gap-1.5 rounded-lg bg-[#182a45] px-3 py-2 text-xs font-bold text-white"><Plus className="h-4 w-4"/> Add Product</button>}
          {canModify && canManageCategories && (
            <button
              type="button"
              onClick={() => setIsCategoryModalOpen(true)}
              className="shrink-0 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold px-3 py-2 rounded-lg transition"
            >
              Add Category
            </button>
          )}
        </div></div><div className="flex flex-wrap items-end gap-2"><div className="relative w-full min-w-0 sm:min-w-[200px] sm:flex-1">
          <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
          <input
            aria-label="Search product catalog" id="catalog-search"
            type="text"
            placeholder="Search name, code, barcode, brand or shelf..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 bg-slate-50 text-slate-800 text-xs rounded-lg border border-slate-200 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-sans"
          />
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <Filter className="w-4 h-4 text-slate-400 shrink-0" />
          <select
            aria-label="Filter products by category" id="catalog-category-filter"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-40 bg-slate-50 border border-slate-200 p-2 rounded-lg text-xs font-sans text-slate-700"
          >
            <option value="All">All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <select aria-label="Stock filter" value={stockFilter} onChange={e=>setStockFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
            {['All','Available','Low','Out','No photo'].map(v=><option key={v} value={v}>{v==='All'?'All stock':v}</option>)}
          </select>
          <select aria-label="Filter catalogue by shelf" value={locationFilter} onChange={e=>setLocationFilter(e.target.value)} className="max-w-[180px] rounded-lg border border-slate-200 bg-white p-2 text-xs"><option value="">All shelves</option>{catalogLocations.map(v=><option key={v}>{v}</option>)}</select>
          <select aria-label="Filter catalogue by product status" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)} className="rounded-lg border border-slate-200 bg-white p-2 text-xs"><option value="">All product statuses</option><option>Active</option><option>Inactive</option></select>
          <button type="button" onClick={()=>{setSearchTerm('');setCategoryFilter('All');setStockFilter('All');setLocationFilter('');setStatusFilter('');setCatalogPage(1);}} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold">Clear filters</button>
          <button type="button" aria-pressed={showCatalogMetrics} onClick={()=>setShowCatalogMetrics(v=>!v)} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold">{showCatalogMetrics?'Hide metrics':'Show metrics'}</button>
        </div></div>
      </div>

      {/* Catalog Table */}
      <div className="bg-white rounded-xl border border-slate-100 shadow-sm overflow-hidden">
        <div className="max-h-[62dvh] overflow-auto overscroll-contain">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead className="sticky top-0 z-10 bg-slate-50">
              <tr className="bg-slate-50/75 border-b border-slate-100 text-slate-500 font-medium">
                <th className="px-2.5 py-2">SKU / Barcode</th>
                <th className="px-2.5 py-2">Item Details</th>
                <th className="px-2.5 py-2">Department</th>
                <th className="px-2.5 py-2 text-right">Cost Price</th>
                {canActivatePackaging&&<th className="px-2.5 py-2 text-right text-indigo-800">Wholesale</th>}
                <th className="px-2.5 py-2 text-right">Retail</th>
                {showCatalogMetrics && <th className="px-2.5 py-2 text-right">Retail profit / unit</th>}
                {showCatalogMetrics && <th className="px-2.5 py-2 text-right">Retail profit in stock</th>}
                {showCatalogMetrics && <th className="px-2.5 py-2 text-right">Retail markup %</th>}
                <th className="px-2.5 py-2 text-center">Available Stock</th>
                {showCatalogMetrics && <th className="px-2.5 py-2 text-center">Shelving Loc.</th>}
                {canModify && <th className="px-2.5 py-2 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleProducts.map((p) => {
                const rates=p.sharedStockUnits?.units??(p.variants?.length&&!hasSyntheticSingleVariant(p)
                  ?p.variants.map(v=>({...v,label:v.name})):[{...p,label:''}]);
                const catalogPrices=(tier:'wholesalePrice'|'sellingPrice')=>rates.map(rate=>{
                  const amount=rate[tier];
                  return <div key={rate.id} className="flex justify-end gap-2">
                    {rate.label&&<span className="max-w-32 truncate font-normal text-slate-600" title={rate.label}>{rate.label}</span>}
                    <span>{validPrice(amount)?currencySymbol+moneyValue(amount):'—'}</span>
                  </div>;
                });
                const markup = p.costPrice > 0 ? ((p.sellingPrice - p.costPrice) / p.costPrice) * 100 : 0;
                const unitProfit = p.sellingPrice - p.costPrice;
                const stockProfit = unitProfit * p.quantity;
                const isLow = p.quantity <= p.reorderLevel;
                const isOut = p.quantity <= 0;

                return (
                  <tr key={p.id} id={`catalog-row-${p.id}`} className="hover:bg-slate-50/50 transition duration-150">
                    <td className="px-2.5 py-2 tabular-nums">
                      <span className="text-indigo-600 font-semibold block text-xs">{p.sku}</span>
                      <span className="text-slate-400 text-[10px] flex items-center gap-1 mt-0.5">
                        <Barcode className="w-3.5 h-3.5 shrink-0" /> {p.barcode}
                      </span>
                      {p.internalCode ? (
                        <span className="text-[10px] mt-1 inline-block px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold">
                          Internal: {p.internalCode}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2.5 py-2">
                      <div className="flex items-center gap-2">
                        <div className="relative h-12 w-12 rounded-lg overflow-hidden bg-white border border-slate-200 shrink-0">
                          <div className="absolute inset-0 flex items-center justify-center text-slate-400"><Package className="h-5 w-5" aria-hidden="true"/></div>
                          {sanitizeImageSrc(p.imageUrl) ? (
                            <img src={sanitizeImageSrc(p.imageUrl) || undefined} alt={p.name} loading="lazy" decoding="async" className="relative h-full w-full object-contain bg-white" onError={event=>{event.currentTarget.style.visibility="hidden";}} />
                          ) : (
                            <div className="h-full w-full flex items-center justify-center text-slate-400" title="No product photo"><Package className="h-5 w-5" aria-hidden="true"/></div>
                          )}
                        </div>
                        <div>
                        <button type="button" onClick={()=>setExpandedProduct(v=>v===p.id?null:p.id)} aria-expanded={expandedProduct===p.id} className="text-left font-semibold text-slate-900 text-xs max-w-[28rem] hover:underline" title={p.name}>
                          {p.name}
                        </button>
                        {links?.allowed.includes('inventory')&&<button type="button" onClick={()=>links.openStock(p.id)}
                        aria-label={'Manage stock for '+p.name} className="mx-auto block rounded px-2 py-1 text-xs font-semibold text-sky-800 hover:underline">Manage stock</button>}
                      {expandedProduct===p.id && <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                          Brand: {p.brand || 'Generic'} · Warranty: {p.warranty} · Location: {p.location || '-'} · Reorder: {p.reorderLevel}
                        </span>}
                        </div>
                      </div>
                    </td>
                    <td className="px-2.5 py-2">
                      <span className="inline-block px-2 py-0.5 rounded-full text-[9px] tabular-nums font-bold bg-slate-100 text-slate-600">
                        {p.category}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-right tabular-nums text-slate-600">
                      {currencySymbol}{moneyValue(p.costPrice)}
                    </td>
                    {canActivatePackaging&&<td className="px-2.5 py-2 text-right tabular-nums font-semibold text-indigo-800">
                      {catalogPrices('wholesalePrice')}
                      {missingWholesale(p)&&<span className="mt-1 block text-xs font-semibold text-amber-900">Check wholesale price</span>}
                    </td>}
                    <td className="px-2.5 py-2 text-right tabular-nums font-semibold text-slate-900">
                      {catalogPrices('sellingPrice')}
                    </td>
                    {showCatalogMetrics && <td className={`px-2.5 py-2 text-right tabular-nums font-bold ${unitProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {unitProfit >= 0 ? '+' : '-'}{currencySymbol}{moneyValue(Math.abs(unitProfit))}
                    </td>}
                    {showCatalogMetrics && <td className={`px-2.5 py-2 text-right tabular-nums font-bold ${stockProfit >= 0 ? 'text-indigo-600' : 'text-rose-600'}`}>
                      {stockProfit >= 0 ? '+' : '-'}{currencySymbol}{moneyValue(Math.abs(stockProfit))}
                    </td>}
                    {showCatalogMetrics && <td className="px-2.5 py-2 text-right tabular-nums text-emerald-600 font-bold">
                      {markup.toFixed(0)}%
                    </td>}
                    <td className="px-2.5 py-2 text-center">
                      <span
                        className={`inline-block px-3 py-1 tabular-nums font-bold rounded-lg text-xs leading-none ${
                          isOut
                            ? 'bg-rose-100 text-rose-700'
                            : isLow
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {p.quantity} {p.sharedStockUnits?.baseUnit || ""} {isOut ? 'OUT' : isLow ? 'LOW' : 'OK'}
                      </span>
                      {p.sharedStockUnits?.units.filter(unit=>Number.isSafeInteger(unit.baseUnits)&&unit.baseUnits>1).map(unit=><span key={unit.id} className="block text-[10px] text-slate-600"> {unitCount(Math.floor(p.quantity/unit.baseUnits),unit.label)} + {unitCount(p.quantity%unit.baseUnits,p.sharedStockUnits!.baseUnit)}</span>)}
                      {expandedProduct===p.id && <span className="block text-[9px] text-slate-500">Reorder: {p.reorderLevel}</span>}
                    </td>
                    {showCatalogMetrics && <td className="px-2.5 py-2 text-center text-slate-500 tabular-nums text-[10px]">
                      <div className="flex items-center justify-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400" />
                        <span>{p.location || '-'}</span>
                      </div>
                    </td>}

                    {/* Modification trigger icons */}
                    {canModify && (
                      <td className="px-2.5 py-2 text-right space-x-1 whitespace-nowrap">
                        <button
                          id={`btn-edit-prod-${p.id}`}
                          onClick={() => handleOpenEdit(p)}
                          className="p-1.5 hover:bg-slate-100 rounded text-slate-500 hover:text-slate-800 inline-block transition"
                          aria-label={"Edit "+p.name} title="Edit product"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          id={`btn-delete-prod-${p.id}`}
                          onClick={() => handleDelete(p.id, p.name)}
                          className="p-1.5 hover:bg-rose-50 rounded text-slate-400 hover:text-rose-600 inline-block transition"
                          aria-label={"Delete "+p.name} title="Delete product"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}

              {filtered.length === 0 && (
                <tr>
                  <td colSpan={(showCatalogMetrics ? 10 : 6)+(canModify ? 1 : 0)+(canActivatePackaging ? 1 : 0)} className="text-center py-8 text-slate-400 font-sans border-t border-slate-100">
                    <Package className="w-12 h-12 mx-auto text-slate-200" />
                    <p className="text-sm font-semibold mt-2">No matching products</p>
                    <p className="text-xs text-slate-500">Adjust your search or clear filters</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
          <span>{filtered.length ? (currentPage-1)*pageSize+1 : 0}–{Math.min(currentPage*pageSize,filtered.length)} of {filtered.length} products</span>
          <div className="flex flex-wrap items-center gap-2"><label>Rows <select value={pageSize} onChange={e=>setPageSize(Number(e.target.value))} className="rounded border p-1">{[10,25,50,100].map(n=><option key={n}>{n}</option>)}</select></label>
          <button type="button" disabled={currentPage<=1} onClick={()=>setCatalogPage(currentPage-1)} className="rounded border px-2 py-1 disabled:opacity-40">Previous</button><span>{currentPage} / {pageCount}</span><button type="button" disabled={currentPage>=pageCount} onClick={()=>setCatalogPage(currentPage+1)} className="rounded border px-2 py-1 disabled:opacity-40">Next</button></div>
        </div>
      </div>

      {confirmation.request&&<ConfirmationDialog request={confirmation.request} onDecision={confirmation.settle}/>}
      {unsavedAction&&<UnsavedEditorDialog title={guided&&(!lastStep||optional)?'Leave product setup?':'Save product changes?'} onDecision={settleUnsavedEditor}
        {...(guided&&(!lastStep||optional)?{description:'This product has not been saved. Continue setup, discard changes or stay on this step.',saveLabel:'Continue setup'}:{})}/>}
      {/* FORM MODAL PANEL (DRAWER overlay style) */}
      {isFormOpen && createPortal(
        <div id="product-modal-root" className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 z-[100]">
          <EditorDialogFrame title={editingProduct ? 'Edit product' : 'Add product'}
            subtitle={editingProduct ? editingProduct.name+' · '+editingProduct.sku : optional?'Optional product details':
              'Step '+(stepIndex+1)+' of '+steps.length+' · '+(step==='info'?'What are you adding?':step==='stock'?(variants.length?'Enter stock for each variant':'Count full packs and loose units once'):step==='prices'?'Enter wholesale and retail prices':'Review before saving')}
            section="Product catalog" closeLabel="Close product editor"
            busy={isSubmitting||isUploadingImage} onClose={requestCloseEditor}
            closeOnly={guided}>
            <form id="ars-product-editor" onSubmit={handleSubmit} onInvalidCapture={revealInvalidProductField} onChange={e=>{(e.target as HTMLElement).removeAttribute('aria-invalid');setProductValidation('')}}
              onKeyDown={e=>{if(guided&&lastStep&&e.key==='Enter'&&e.target instanceof HTMLInputElement){e.preventDefault();document.getElementById('btn-submit-prod')?.focus();}}}
              className="min-h-0 flex flex-1 flex-col text-xs font-sans">
              {guided?<ProductProgress step={step} steps={steps} variants={!!variants.length} go={goTo} disabled={isSubmitting||isUploadingImage}/>:
              <nav aria-label="Product editor sections"  className="shrink-0 flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2">{productTabs.map(([id,label])=><button key={id} type="button" aria-pressed={productTab===id} aria-controls={`ars-product-tab-${id}`} disabled={isSubmitting||isUploadingImage} onClick={()=>setProductTab(id)} className={"shrink-0 rounded-lg px-3 py-2 text-xs font-semibold "+(productTab===id?"bg-[#182a45] text-white":"text-slate-600 hover:bg-slate-100")}>{label}</button>)}</nav>}
              {productValidation&&<p role="alert" className="shrink-0 border-b border-rose-200 bg-rose-50 px-4 py-2 text-sm text-rose-800">{productValidation}</p>}
              <div ref={guideBody} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto overscroll-contain focus:outline-none bg-slate-50/70 px-4 py-4 sm:px-6">
              <section id="ars-product-tab-quick" data-product-tab="quick" hidden={productTab!=='quick'}><div className="grid grid-cols-2 gap-3">
                {showInfo&&<>
                <div className="col-span-2 sm:col-span-1">
                  <label className="block text-slate-700 font-semibold mb-1" htmlFor="input-prod-category">Category *</label>
                  <input
                    id="input-prod-category"
                    type="text"
                    required
                    value={category}
                    onChange={(e) => handleCategoryChange(e.target.value)}
                    list="catalog-category-suggestions"
                    placeholder="Choose or type a category"
                    className="w-full bg-white border border-slate-300 p-2 rounded-lg text-sm text-slate-800 focus:border-indigo-500"
                  />
                  <datalist id="catalog-category-suggestions">
                    {categories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>


                    <div className="col-span-2 sm:col-span-1">
                      <label className="block text-slate-700 font-semibold mb-1" htmlFor="input-prod-name">Product name *</label>
                      <input
                        id="input-prod-name"
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder="e.g. PVC Pipe 1 inch"
                        className="w-full bg-white border border-slate-300 p-2 rounded-lg text-sm focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    {matchingProducts.length > 0 && (
                      <div role="alert" className="col-span-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
                        <div className="font-bold">This product name is already in your catalog.</div>
                        <p className="mt-1 text-xs">Check the existing product before adding another one.</p>
                        {matchingProducts.map((match) => (
                          <button key={match.id} type="button" onClick={() => requestEditorExit(()=>handleOpenEdit(match))}
                            className="mt-2 block w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-left text-xs font-semibold text-amber-900 hover:bg-amber-100">
                            Edit existing: {match.name} · {match.sku}
                          </button>
                        ))}
                      </div>
                    )}

                    <details className="col-span-2 min-w-0 rounded-lg border border-slate-200 bg-white px-3" open={!!editingProduct}>
                      <summary className="cursor-pointer py-2.5 text-slate-600">
                        <strong className="text-slate-800">Product code &amp; barcode</strong>
                        <span className="ml-2 font-mono [overflow-wrap:anywhere]">{sku}{barcode!==sku&&' / '+barcode}</span>
                        <span className="ml-2 font-semibold text-indigo-800">Edit codes</span>
                      </summary>
                      <div className="grid grid-cols-1 gap-3 pb-3 sm:grid-cols-2">
                     <div>
                      <label className="block text-slate-500 font-semibold mb-1" htmlFor="input-prod-sku">Product code (SKU) *</label>
                      <input
                        id="input-prod-sku"
                        type="text"
                        required
                        value={sku}
                        onChange={(e) => setSku(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 uppercase font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-500 font-semibold mb-1" htmlFor="input-prod-barcode">Barcode / Internal Scan Code *</label>
                      <input
                        id="input-prod-barcode"
                        type="text"
                        required
                        value={barcode}
                        onChange={(e) => setBarcode(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                      />
                    </div>
                     </div>
                    </details>
                </>}
                {(showInfo||showStock)&&<div className="ars-stock-setup col-span-2 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 bg-white p-3">

                    {!editingProduct&&showInfo&&canActivatePackaging&&!saleRules.measure&&!variants.length&&<>
                      <label className="min-w-0 font-semibold text-slate-700">Stock unit
                        <select className="mt-1 block w-full rounded-lg border border-slate-300 bg-white p-2 text-sm"
                          value={newProductMultipleUnits?baseUnit:''} onChange={e=>{
                            if(packs.length){notify.warning('Remove the extra selling units before changing the stock unit.');return;}
                            if(e.target.value&&hasSpecifications){
                              setProductValidation('Clear category specifications in More product options before adding selling units.');return;
                            }
                            setProductValidation('');
                            setNewProductMultipleUnits(!!e.target.value);
                            setBaseUnit((e.target.value||'Piece') as StockUnit);
                          }}>
                          <option value="">Single unit (no packs)</option>
                          {stockUnits.map(unit=><option key={unit}>{unit}</option>)}
                        </select>
                      </label>
                      {!newProductMultipleUnits&&!hasSpecifications&&<button type="button"
                        className="self-end rounded-lg border border-indigo-300 bg-indigo-50 px-3 py-2 font-semibold text-indigo-900"
                        onClick={()=>{setProductValidation('');setBaseUnit('Piece');setNewProductMultipleUnits(true);togglePack('Box');}}>
                        Sell by piece and box
                      </button>}
                    </>}
                    {showInfo&&newProductMultipleUnits&&<>
                      {packChoices(baseUnit).length>0&&<fieldset className="col-span-2">
                        <legend className="font-semibold text-slate-800">Also sell by <span className="font-normal text-slate-500">(optional)</span></legend>
                        <div className="mt-1 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                          {packChoices(baseUnit).map(label=>{
                            const checked=packs.some(p=>p.label===label);
                            return <button key={label} type="button" aria-pressed={checked} onClick={()=>togglePack(label)}
                              className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:border-indigo-500 aria-pressed:border-indigo-700 aria-pressed:bg-indigo-700 aria-pressed:text-white">
                              {checked?<Check className="size-4" aria-hidden="true"/>:<Plus className="size-4" aria-hidden="true"/>}{label}
                            </button>;
                          })}
                        </div>
                      </fieldset>}
                      {packs.length>0&&<p className="col-span-2 text-slate-600"> {simpleBox?'Enter all pieces and leave boxes at zero, or enter full boxes and loose pieces. Count each piece once.':'Enter full packs and loose stock separately in Units & stock.'} Pack sizes are fixed after saving.</p>}
                    </>}
                    {guided&&showInfo&&!newProductMultipleUnits&&!saleRules.measure&&<div className="col-span-2">
                      {variants.length?<p className="font-semibold text-indigo-900">Stock is tracked separately for each size or colour. Enter variants on the next step.</p>:
                       <button type="button" onClick={()=>{
                        if(hasSpecifications){
                          setProductValidation('Clear category specifications in More product options before entering separate variants.');return;
                        }
                        if(quantity||costPrice||sellingPrice||newTierPrices.pieceWholesale||newTierPrices.pieceDealer){
                          setProductValidation('Clear the single unit stock and prices before switching to separate variants.');return;
                        }
                        setProductValidation('');addVariant();
                       }} className="rounded-lg border bg-white px-3 py-2 font-semibold text-indigo-800">+ Separate sizes or colours</button>}
                    </div>}
                    {showStock&&<>
                    <div className="min-w-0">
                      <label className="block text-slate-700 font-semibold mb-1" htmlFor="input-prod-cost">Buying cost{!editingProduct&&newProductMultipleUnits?' per '+baseUnit:''} ({currencySymbol})</label>
                      <input
                        id="input-prod-cost"
                        type="number"
                        step="0.01"
                        min="0"
                        value={costPrice}
                        onChange={(e) => setCostPrice(Number(e.target.value))}
                        className="w-full bg-white border border-slate-300 p-2 text-sm rounded-lg focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono"
                      />
                    </div>

                    {(!newProductMultipleUnits||!packs.length)&&<div>
                      <label className="block text-slate-700 font-semibold mb-1" htmlFor="input-prod-qty">{editingProduct ? `Current stock quantity${editingProduct.sharedStockUnits?" ("+editingProduct.sharedStockUnits.baseUnit+")":""}` : newProductMultipleUnits?"Opening stock ("+baseUnit+")":"Opening stock quantity"}</label>
                      <input
                        id="input-prod-qty"
                        type="number"
                        min="0"
                        value={quantity}
                        onChange={(e) => setQuantity(Number(e.target.value))}
                        className="w-full bg-white border border-slate-300 p-2 text-sm rounded-lg focus:outline-none focus:border-amber-500 font-mono"
                      />
                    </div>}

                    </>}
                    {showStock&&!!packs.length&&<p className="self-end pb-2 text-sm text-slate-700">{simpleBox?'Enter the number of pieces in one box.':'Enter each pack size in '+unitPlurals[baseUnit]+'.'}</p>}
                </div>}
                    {editingProduct?.sharedStockUnits&&<div className="col-span-2">
                      <SellingPriceTable currency={currencySymbol} rows={unitRows(editingProduct.sharedStockUnits,costPrice,false)}/>
                      <p className="mt-2 text-xs text-slate-600">Use Edit selling unit prices below to change rates. Stock is stored in the base unit.</p>
                    </div>}
                    {showStock&&newProductMultipleUnits&&!!packs.length&&<section aria-label="Opening stock by unit" className="col-span-full rounded-xl border bg-white text-sm">
                      <div className="ars-stock-guide ars-stock-head bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
                        <span>Unit</span><span>Pack size</span><span>Opening qty</span><span className="text-right">Total</span>
                      </div>
                      {newPrices.map((_,index)=>{
                        const pack=packs[index-1];
                        const label=pack?.label??baseUnit;
                        const fixed=!pack||!!fixedFactor(label);
                        const sizeLabel=baseUnit==='Piece'&&label==='Box'?'Pieces per box':unitPlurals[baseUnit]+' per '+label.toLowerCase();
                        const qtyLabel=pack?'Opening stock ('+label+')':baseUnit==='Piece'?'Opening loose pieces':'Opening stock ('+baseUnit+')';
                        return <div key={label} className="ars-stock-guide border-t border-slate-100 px-3 py-2">
                          <strong>{simpleBox?(pack?'Full boxes':'Pieces'):label}</strong>
                          {fixed?<div className="self-center">
                            <strong className="text-sm">{unitCount(pack?Number(pack.factor):1,baseUnit)}</strong>
                            <p className="mt-1 font-semibold text-teal-800">{pack?'Automatic':'Stock unit'}</p>
                          </div>:<label className="min-w-0">
                            <span className="mobile-label font-semibold">{sizeLabel}</span>
                            <span className="flex items-center gap-1.5">
                              <input type="number" min="2" max="2147483647" step="1" inputMode="numeric" required
                                aria-label={sizeLabel} title={baseUnit==='Piece'&&label==='Box'?'Number of loose pieces in one box':sizeLabel}
                                value={pack.factor} onChange={e=>updatePack(label,{factor:e.target.value})}
                                placeholder={simpleBox?'Pieces per box':'Size'} className="w-full rounded-lg border border-indigo-300 bg-white p-2"/>
                              <span className="shrink-0 whitespace-nowrap text-slate-600">{unitPlurals[baseUnit]}</span>
                            </span>
                          </label>}
                          <label>
                            <span className="mobile-label font-semibold">{qtyLabel}</span>
                            <input type="number" min="0" max="2147483647" step="1" inputMode="numeric" aria-label={qtyLabel}
                              id={pack?undefined:'input-prod-qty'} value={(pack?pack.count:quantity)||''} placeholder="0"
                              onChange={e=>pack?updatePack(label,{count:Number(e.target.value)}):setQuantity(Number(e.target.value))}
                              className="w-full rounded-lg border border-slate-300 p-2"/>
                          </label>
                          <div className="text-right font-semibold text-teal-900"><span className="mobile-label text-slate-600">Total</span>
                            {pack&&!pack.factor?'—':unitCount(pack?pack.count*Number(pack.factor):quantity,baseUnit)}
                          </div>
                        </div>;
                      })}
                    </section>}
                    {showStock&&newProductMultipleUnits&&!!packs.length&&<div role="status" className="col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-teal-50 px-3 py-2 text-sm text-teal-950">
                      {newOpeningStock===null?<p className="font-semibold text-amber-900">
                        {packs.some(pack=>!pack.factor)?'Enter the size of each box or carton in '+unitPlurals[baseUnit]+'.':'Enter whole pack sizes of at least 2 and check opening quantities.'}
                      </p>:<>
                        {simpleBox?<span><strong>{unitCount(newOpeningStock,'Piece')}</strong>{newOpeningStock>=boxSize?' = '+splitStock:''}</span>:<span>{[...(quantity?[unitCount(quantity,baseUnit)]:[]),...packs.filter(pack=>pack.count).map(pack=>unitCount(pack.count,pack.label))].join(' + ')||'No opening stock'}</span>}
                        <span>Inventory value <strong>{currencySymbol}{(newOpeningStock*costPrice).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></span>
                      </>}
                    </div>}
                    {guided&&(step==='review'||(steps===quickSteps&&step==='prices'))&&
                      <ProductReview name={name} category={category} sku={variants[0]?.sku||sku} currency={currencySymbol}
                        compact={steps===quickSteps} rows={priceRows} go={goTo} stock={stockLabel}
                        quantities={variants.length?variants.map(v=>v.quantity):[quantity,...packs.map(p=>p.count)]}
                        units={variants.length?variants.map(v=>v.unit):[newPrices[0].label,...packs.map(p=>p.label)]}/>}
                    {showPrices&&!editingProduct?.sharedStockUnits&&(guided||!variants.length)&&<SellingPriceTable id="input-prod-sell" currency={currencySymbol}
                      registration={guided} rows={priceRows} expandTiers={focusPrice.current==='dealer'}/>}
                    {editingProduct&&!!variants.length&&<p className="col-span-full text-xs font-semibold">Edit the selling prices for each unit in Variants.</p>}
                    {showInfo&&<>
                    {canActivatePackaging&&<details className="col-span-2 rounded-lg border bg-white px-3" open={!!saleRules.measure||!!saleRules.minimum||!!saleRules.bulkFrom||!!saleRules.bulkPercent}>
                      <summary className="cursor-pointer py-2.5 font-semibold text-slate-700">Measurements, minimum price &amp; bulk discounts {Object.values(saleRules).some(Boolean)?'· configured':'(optional)'}</summary>
                      <div className="grid gap-2 pb-3 sm:grid-cols-2">
                      <label>Stock measurement
                        <select className="mt-1 w-full rounded border bg-white p-2" disabled={!!editingProduct||newProductMultipleUnits||!!variants.length} value={saleRules.measure||''}
                          onChange={e=>setSaleRules({...saleRules,measure:(e.target.value||undefined) as Measure|undefined})}>
                          <option value="">Standard units</option>
                          {Object.entries(measures).map(([unit,rule])=><option key={unit} value={unit}>{unit} · stock in {rule.base}</option>)}
                        </select>
                      </label>
                      {(['minimum','bulkFrom','bulkPercent'] as const).map(key=><label key={key}>
                        {{minimum:'Minimum price per base unit (Rs.)',bulkFrom:'Bulk threshold per line (base units)',bulkPercent:'Automatic discount (%)'}[key]}
                        <input type="number" min={key==='bulkFrom'?1:0.01} max={key==='bulkPercent'?99.99:undefined}
                          step={key==='bulkFrom'?1:0.01} value={saleRules[key]??''} placeholder="Optional"
                          onChange={e=>setSaleRules({...saleRules,[key]:e.target.value===''?undefined:Number(e.target.value)})} className="mt-1 w-full rounded border p-2"/>
                      </label>)}
                      {saleRules.measure&&<p className="sm:col-span-2 font-semibold text-indigo-800">Enter stock and all prices in {measures[saleRules.measure].base}. {quantity} {measures[saleRules.measure].base} = {measuredLabel(saleRules.measure,quantity)}</p>}
                      {saleRules.bulkFrom&&<p className="sm:col-span-2">The higher of the bulk and manual percentages applies. Fixed discounts are additional.</p>}
                    </div></details>}
                <details className="col-span-2 rounded-lg border bg-white px-3" open={!!imageUrl}>
                  <summary className="cursor-pointer py-2.5 font-semibold text-slate-700">Product photo (optional)</summary>
                <div className="col-span-2 rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center gap-3">
                  {sanitizeImageSrc(imageUrl) ? <img src={sanitizeImageSrc(imageUrl) || undefined} alt="Product photo preview" className="h-20 w-20 rounded-lg border border-slate-200 object-contain" /> : <div className="flex h-20 w-20 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50"><Package className="h-7 w-7 text-slate-400" /></div>}
                  <div className="min-w-0 flex-1"><label htmlFor="input-prod-image" className="block font-semibold text-slate-800">{imageUrl ? 'Replace product photo' : 'Add product photo'}</label><input id="input-prod-image" type="file" accept="image/png,image/jpeg,image/webp,image/gif" disabled={isUploadingImage || isSubmitting} onChange={e=>{const file=e.target.files?.[0];if(file)handleImageUpload(file);e.target.value='';}} className="mt-2 block w-full text-xs file:mr-2 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:font-semibold file:text-indigo-700" /><p className="mt-1 text-xs text-slate-500">PNG, JPG, WEBP or GIF · up to 5 MB</p>{isUploadingImage && <p role="status" className="mt-1 text-indigo-700">Uploading image…</p>}{imageUrl && !isUploadingImage && <button type="button" onClick={()=>setImageUrl('')} className="mt-1 font-semibold text-rose-700">Remove photo</button>}</div>
                </div>
                </details>
                <div className="col-span-2"><button type="button" onClick={()=>setProductTab('details')} className="rounded-lg border px-3 py-2 text-xs font-semibold text-indigo-700">More product options (optional)</button></div>
                    </>}
                </div></section>
                <section id="ars-product-tab-details" data-product-tab="details" hidden={productTab!=='details'}><div className="grid grid-cols-2 gap-3">
                  <p className="col-span-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600">Optional product details</p>
                    <div>
                      <label htmlFor="input-prod-brand" className="block text-slate-500 font-semibold mb-1">Manufacturer Brand</label>
                      <input
                        id="input-prod-brand"
                        type="text"
                        value={brand}
                        onChange={(e) => setBrand(e.target.value)}
                        list="catalog-brand-suggestions"
                        placeholder="e.g. Stanley, Hilti, Dewalt"
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                      />
                      <datalist id="catalog-brand-suggestions">
                        {uniqueBrands.map((b) => (
                          <option key={b} value={b} />
                        ))}
                      </datalist>
                    </div>

                    <div>
                      <label htmlFor="input-prod-internal-code" className="block text-slate-500 font-semibold mb-1">Internal Code (Admin Only)</label>
                      <input
                        id="input-prod-internal-code"
                        type="text"
                        value={internalCode}
                        onChange={(e) => setInternalCode(e.target.value.toUpperCase())}
                        placeholder="e.g. YMV, TSK"
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 uppercase font-mono"
                      />
                    </div>

                    <div>
                      <label className="block text-slate-500 font-semibold mb-1" htmlFor="input-prod-reorder">Warning Reorder Level</label>
                      <input
                        id="input-prod-reorder"
                        type="number"
                        min="0"
                        value={reorderLevel}
                        onChange={(e) => setReorderLevel(Number(e.target.value))}
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-mono"
                      />
                    </div>

                    <div>
                      <label htmlFor="input-prod-loc" className="block text-slate-500 font-semibold mb-1">Store Floor location</label>
                      <input
                        id="input-prod-loc"
                        type="text"
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        placeholder="e.g. Aisle 4, Level 2"
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                      />
                    </div>

                    <div>
                      <label htmlFor="input-prod-status" className="block text-slate-500 font-semibold mb-1">Status</label>
                      <select id="input-prod-status"
                        value={status}
                        onChange={(e) => setStatus(e.target.value as 'Active' | 'Inactive')}
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                      >
                        <option value="Active">Active</option>
                        <option value="Inactive">Inactive</option>
                      </select>
                    </div>

                    {showWarranty && (
                      <div className="col-span-2">
                        <label htmlFor="input-prod-warranty" className="block text-slate-500 font-semibold mb-1">Warranty Details</label>
                        <input
                          id="input-prod-warranty"
                          type="text"
                          value={warranty}
                          onChange={(e) => setWarranty(e.target.value)}
                          placeholder="e.g. 1 Year Replacement, No Warranty"
                          className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                        />
                      </div>
                    )}

                    <div className="col-span-2">
                      <label htmlFor="input-prod-desc" className="block text-slate-500 font-semibold mb-1">Technological Description</label>
                      <textarea
                        id="input-prod-desc"
                        rows={2}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Provide heavy hardware specs (dimensions, load capacities, standard certificates)"
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-sans"
                      />
                    </div>

                    <div className="col-span-2">
                      <label htmlFor="input-prod-long-desc" className="block text-slate-500 font-semibold mb-1">Long Description</label>
                      <textarea id="input-prod-long-desc"
                        rows={2}
                        value={longDescription}
                        onChange={(e) => setLongDescription(e.target.value)}
                        placeholder="Detailed product description, specs and usage guidance"
                        className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500 font-sans"
                      />
                    </div>

                {/* Category-Specific Attributes for Simple Product */}
                {!newProductMultipleUnits&&!editingProduct?.sharedStockUnits&&variants.length === 0 && (() => {
                  const categoryDetailFields = getCategoryDetailFields(category);
                  const hasCategoryTemplate = categoryDetailFields.length > 0;
                  if (!hasCategoryTemplate) return null;

                  return (
                    <div className="col-span-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-3">
                      <h4 className="text-slate-700 font-semibold flex items-center gap-1.5">
                        Category Specifications ({category})
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {categoryDetailFields.map((fieldKey) => (
                          <div key={`simple-${fieldKey}`}>
                            <label className="block text-[10px] text-slate-500 font-semibold mb-1">{fieldKey}</label>
                            <input
                              value={String(simpleProductAttributes[fieldKey] || '')}
                              onChange={(e) => setSimpleProductAttributeValue(fieldKey, e.target.value)}
                              placeholder={`Enter ${fieldKey.toLowerCase()}`}
                              className="w-full bg-slate-50 border border-slate-200 p-2 rounded text-xs focus:outline-none focus:border-amber-500"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                </div></section>
                <section id="ars-product-tab-variants" data-product-tab="variants" hidden={productTab!=='variants'}><div className="grid grid-cols-2 gap-3">
                <div className="col-span-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-slate-700 font-semibold flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-indigo-500" /> {guided?'Sizes or colours':'Product Variants (Unit-Based Pricing)'}
                    </h4>
                    <button
                      type="button"
                      disabled={newProductMultipleUnits||!!editingProduct?.sharedStockUnits}
                      onClick={addVariant}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <PlusCircle className="w-3.5 h-3.5" /> Add Variant
                    </button>
                  </div>

                  {(!guided||step==='stock')&&variants.map((variant, variantIndex) => (
                    <div key={variant.id} className="rounded-md border border-slate-200 bg-white p-3 space-y-2">
                      {(() => {
                        const categoryDetailFields = getCategoryDetailFields(category);
                        const hasCategoryTemplate = categoryDetailFields.length > 0;

                        return (
                          <>
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
                        <label className="text-xs font-semibold text-slate-700">Variant name
                        <input required={guided}
                          value={variant.name}
                          onChange={(e) => updateVariant(variantIndex, { name: e.target.value })}
                          placeholder="Variant name (e.g. Large / 12W)"
                          className="mt-1 block w-full bg-slate-50 border border-slate-200 p-2 rounded"
                        />
                        </label>
                        <label className="text-xs font-semibold text-slate-700">Unit
                        <select
                          value={variant.unit}
                          onChange={(e) => updateVariant(variantIndex, { unit: e.target.value })}
                          className="mt-1 block w-full bg-slate-50 border border-slate-200 p-2 rounded"
                        >
                          {unitOptions.map((unit) => (
                            <option key={unit} value={unit}>{unit}</option>
                          ))}
                        </select>
                        </label>
                        <label className="text-xs font-semibold text-slate-700">Product code
                        <input required={guided}
                          value={variant.sku}
                          onChange={(e) => updateVariant(variantIndex, { sku: e.target.value })}
                          placeholder="Variant SKU"
                          className="mt-1 block w-full bg-slate-50 border border-slate-200 p-2 rounded font-mono"
                        />
                        </label>
                        <label className="text-xs font-semibold text-slate-700">Barcode
                        <input required={guided}
                          value={variant.barcode}
                          onChange={(e) => updateVariant(variantIndex, { barcode: e.target.value })}
                          placeholder="Variant Barcode"
                          className="mt-1 block w-full bg-slate-50 border border-slate-200 p-2 rounded font-mono"
                        />
                        </label>
                        <label className="text-xs font-semibold text-slate-700">Buying cost
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={variant.costPrice}
                          onChange={(e) => updateVariant(variantIndex, { costPrice: Number(e.target.value) })}
                          placeholder="Cost"
                          className="mt-1 block w-full bg-slate-50 border border-slate-200 p-2 rounded"
                        />
                        </label>
                        <label className="text-xs font-semibold text-slate-700">{guided?'Opening quantity':'Stock quantity'}
                        <input
                          type="number"
                          min="0"
                          value={variant.quantity}
                          onChange={(e) => updateVariant(variantIndex, { quantity: Number(e.target.value) })}
                          placeholder="Stock"
                          className="mt-1 block w-full bg-slate-50 border border-slate-200 p-2 rounded"
                        />
                        </label>
                        <label className="text-xs font-semibold text-slate-700">Reorder level
                        <input
                          type="number"
                          min="0"
                          value={variant.reorderLevel}
                          onChange={(e) => updateVariant(variantIndex, { reorderLevel: Number(e.target.value) })}
                          placeholder="Reorder"
                          className="mt-1 block w-full bg-slate-50 border border-slate-200 p-2 rounded"
                        />
                        </label>
                        {editingProduct&&<SellingPriceTable expandTiers={focusPrice.current==='dealer'} currency={currencySymbol} rows={[priceRows[variantIndex]]}/>}
                      </div>

                      <details open={!!editingProduct||Object.keys(variant.attributes||{}).length>0}>
                        <summary className="cursor-pointer py-1 font-semibold text-indigo-800">More variant details (optional)</summary>
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-semibold text-slate-600">
                            {hasCategoryTemplate ? 'Category Detail Fields' : 'Dynamic Attributes'}
                          </p>
                          {!hasCategoryTemplate && (
                            <button
                              type="button"
                              onClick={() => addVariantAttribute(variantIndex)}
                              className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-700"
                            >
                              + Add Attribute
                            </button>
                          )}
                        </div>

                        {hasCategoryTemplate ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {categoryDetailFields.map((fieldKey) => (
                              <div key={`${variant.id}-${fieldKey}`}>
                                <label className="block text-[10px] text-slate-500 font-semibold mb-1">{fieldKey}</label>
                                <input
                                  value={String((variant.attributes || {})[fieldKey] || '')}
                                  onChange={(e) => setCategoryAttributeValue(variantIndex, fieldKey, e.target.value)}
                                  placeholder={`Enter ${fieldKey.toLowerCase()}`}
                                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded"
                                />
                              </div>
                            ))}
                          </div>
                        ) : (
                          Object.entries(variant.attributes || {}).map(([attrKey, attrValue]) => (
                            <div key={`${variant.id}-${attrKey}`} className="grid grid-cols-2 gap-2">
                              <input
                                value={attrKey}
                                onChange={(e) => updateVariantAttribute(variantIndex, attrKey, e.target.value, String(attrValue ?? ''))}
                                placeholder="Attribute (e.g. Watt, Volume, Color)"
                                className="bg-slate-50 border border-slate-200 p-2 rounded"
                              />
                              <div className="flex gap-2">
                                <input
                                  value={String(attrValue ?? '')}
                                  onChange={(e) => updateVariantAttribute(variantIndex, attrKey, attrKey, e.target.value)}
                                  placeholder="Value"
                                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded"
                                />
                                <button
                                  type="button"
                                  onClick={() => removeVariantAttribute(variantIndex, attrKey)}
                                  className="px-2 rounded bg-rose-50 text-rose-600 hover:bg-rose-100"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>

                      </details>
                          </>
                        );
                      })()}

                      {(guided||variants.length > 1) && (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={async() => {
                              if(guided&&!await confirmation.ask({title:'Remove this variant?',message:variant.name+' and its unsaved entries will be removed.',confirmLabel:'Remove variant',destructive:true}))return;
                              removeVariant(variantIndex);
                            }}
                            className="text-[11px] font-semibold text-rose-600 hover:text-rose-700"
                          >
                            Remove Variant
                          </button>
                        </div>
                      )}
                    </div>
                  ))}

                  <p className="text-[10px] text-slate-500">
                    Example: Paint variant "20 Liter" with attributes Volume=20L and Finish=Matte, or Light variant "12W" with Watt=12W and Color=Warm White.
                  </p>
                </div>

                </div></section>
              </div>

              {editingProduct && <div className="px-4 py-2"><button type="button" disabled={packagingBusy || isSubmitting || isUploadingImage || editorDirty} title={editorDirty?'Save or discard product edits before configuring selling units.':undefined} onClick={()=>openPackaging(editingProduct)} className="rounded border border-indigo-200 px-3 py-2 text-xs font-semibold text-indigo-700" >{editingProduct.sharedStockUnits?'Edit selling unit prices':'Configure selling units'}</button></div>}
              {/* Submitting buttons */}
              <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 sm:px-5 flex flex-wrap items-center gap-3">
                <div role="status" className="w-full sm:w-auto sm:flex-1 text-xs text-slate-600">
                  {newProductMultipleUnits&&newOpeningStock!==null&&(!packs.length||simpleBox||step!=='info')&&<strong className="mr-2 text-sm text-teal-900">Opening stock {unitCount(newOpeningStock,baseUnit)}</strong>}
                  {editorDirty?'Unsaved changes':editingProduct?'No unsaved changes':'* Required'}
                  {showLowStock&&(!guided||showStock)&&<p className="mt-1 flex items-center gap-1 font-semibold text-amber-900">
                    <AlertTriangle className="size-4 shrink-0" aria-hidden="true"/>
                    {shownQuantity===0?'No stock yet. Add stock before selling.':'Low stock. Reorder level is '+reorderLevel+'.'}
                  </p>}
                </div>
                <button
                  type="button"
                  disabled={isSubmitting||isUploadingImage}
                  onClick={requestCloseEditor}
                  className="flex-1 sm:flex-none px-5 py-2.5 text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                {guided&&(optional||stepIndex>0)&&<button type="button" disabled={isSubmitting||isUploadingImage}
                  onClick={()=>goTo(optional?'info':steps[stepIndex-1])}
                  className="rounded-lg border bg-white px-4 py-2.5 text-sm font-semibold text-slate-800">Back</button>}
                <button
                  key={guided?(optional?'details':step):'edit'}
                  id="btn-submit-prod"
                  type="submit"
                  disabled={isSubmitting || isUploadingImage}
                  className="flex-1 sm:flex-none px-5 py-2.5 text-sm font-bold text-white bg-[#182a45] hover:bg-slate-700 rounded-lg shadow-xs transition"
                >
                  {isSubmitting ? 'Saving product...' : editingProduct ? 'Save Changes' : optional?'Done':lastStep?'Save Product & Finish':step==='prices'?'Next · Review':'Next'}
                </button>
              </div>
            </form>
          </EditorDialogFrame>
        </div>, document.body
      )}

      {packagingProduct && createPortal(
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/45 p-3">
          <section role="dialog" aria-modal="true" aria-label="Packaging units" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();void closePackaging();}}}
            className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-xl bg-white p-4 text-slate-900 sm:p-5 shadow-xl space-y-4">
            <h3 className="text-lg font-bold">Selling units · {packagingProduct.name}</h3>
            <p className="text-xs text-slate-700 bg-slate-50 p-3 rounded">{packagingProduct.sharedStockUnits ? "Prices apply to each selling unit. Changing a price keeps the pack size and stock balance unchanged." : "Save a draft, then check eligibility. A manager must confirm activation."}</p>
            <fieldset disabled={packagingBusy || (!!packagingProduct.sharedStockUnits && !canActivatePackaging)} className="space-y-4">
            {packagingProduct.sharedStockUnits?<SellingPriceTable expandTiers={focusPrice.current==='dealer'} currency={currencySymbol} rows={unitRows(packaging,packagingProduct.costPrice,canActivatePackaging)}/>:<>
            <datalist id="ars-stock-units">{unitOptions.map(unit=><option key={unit} value={unit}/>)}</datalist>
            <p className="text-xs">One pair contains 2 pieces. One dozen contains 12 stock units. Enter box and carton sizes in the selected stock unit.</p>
            <label className="block text-sm">Base stock unit
              <input list="ars-stock-units" className="block w-full border rounded p-2" disabled={!!packagingProduct.sharedStockUnits} value={packaging.baseUnit} onChange={e=>changeDraftUnit(e.target.value)}/>
            </label>
            <div className="space-y-2">
              {packaging.units.map((unit,index)=>(
                <div key={unit.id} className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end border rounded p-2">
                  <label className="text-xs">U/M<input list="ars-stock-units" className="w-full border rounded p-2" disabled={!!packagingProduct.sharedStockUnits} value={unit.label} onChange={e=>changeDraftUnit(e.target.value,index)}/></label>
                  <label className="text-xs">Base units<input type="number" min="1" step="1" className="w-full border rounded p-2" readOnly={prescribedSize(packaging.baseUnit,unit.label)===unit.baseUnits} value={unit.baseUnits||''} placeholder="Enter size" onChange={e=>setPackaging(old=>({...old,units:old.units.map((u,i)=>i===index?{...u,baseUnits:Number(e.target.value)}:u)}))}/></label>
                  <label className="text-xs">Selling price<input type="number" min="0" step="0.01" className="w-full border rounded p-2" value={unit.sellingPrice} onChange={e=>setPackaging(old=>({...old,units:old.units.map((u,i)=>i===index?{...u,sellingPrice:Number(e.target.value)}:u)}))}/></label>
                  {(['wholesalePrice','dealerPrice'] as const).map(key=><label key={key} className="text-xs">{key==='wholesalePrice'?'Wholesale (optional)':'Dealer (optional)'}<input type="number" min="0.01" step="0.01" className="w-full border rounded p-2" value={unit[key]??''} onChange={e=>setPackaging(old=>({...old,units:old.units.map((u,i)=>i===index?{...u,[key]:e.target.value===''?undefined:Number(e.target.value)}:u)}))} placeholder="Not configured"/></label>)}
                  <button type="button" disabled={packagingBusy || !!packagingProduct.sharedStockUnits} className="text-xs text-rose-700 p-2" onClick={()=>setPackaging(old=>({...old,units:old.units.filter(u=>u.id!==unit.id)}))}>Remove</button>
                </div>
              ))}
            </div>
            <button type="button" disabled={packagingBusy || !!packagingProduct.sharedStockUnits || packaging.units.length>=30} className="border rounded p-2 text-sm" onClick={()=>setPackaging(old=>({...old,units:[...old.units,{id:crypto.randomUUID(),label:'',baseUnits:0,sellingPrice:0}]}))}>+ Add selling unit</button>
            </>}
            </fieldset>
            {!packagingProduct.sharedStockUnits && (packagingProduct.quantity>0 || Number(packagingProduct.wholesalePrice||0)!==0 || Number(packagingProduct.dealerPrice||0)!==0 || (historyLines?.length || 0)>0) && <section className="rounded-lg border border-slate-300 p-3 space-y-2">
              <h4 className="font-semibold text-sm">Existing stock conversion preview</h4>
              <p className="text-xs text-slate-600">Select the unit represented by the current inventory. Review the calculation before confirming conversion. Historical sales require individual verification. Purchases, quotations and independent variants remain protected.</p>
              <label className="block text-xs">Current stock unit<select className="w-full border rounded p-2" value={legacyUnitId} onChange={e=>setLegacyUnitId(e.target.value)}><option value="">Select current unit explicitly</option>{packaging.units.map(u=><option key={u.id} value={u.id}>{u.label} ({u.baseUnits} base units)</option>)}</select></label>
              {conversionPreview?.error && <p role="alert" className="text-xs text-rose-700">{conversionPreview.error}</p>}
              {conversionPreview?.result && <div className="grid grid-cols-2 gap-2 text-xs">
                <div>Current stock<strong className="block">{conversionPreview.result.oldQuantity} {conversionPreview.result.legacyUnit}</strong></div>
                <div>Converted stock<strong className="block">{conversionPreview.result.newQuantity} {conversionPreview.result.baseUnit}</strong></div>
                <div>Current inventory value<strong className="block">Rs. {conversionPreview.result.valueBefore.toFixed(2)}</strong></div>
                <div>Converted inventory value<strong className="block">Rs. {conversionPreview.result.valueAfter.toFixed(2)}</strong></div>
                <div>Cost per base unit<strong className="block">Rs. {conversionPreview.result.newCostPrice.toFixed(2)}</strong></div>
                <div>Converted reorder level<strong className="block">{conversionPreview.result.newReorderLevel}</strong></div>
                <p className="col-span-2 text-amber-800">{conversionPreview.result.eligible?'Arithmetic checks passed. Save the draft and check eligibility before conversion. The server will recheck stock and transaction history.':conversionPreview.result.reasons.join(' ')}</p>
              </div>}
              {!!conversionTierIssues.length&&<div role="alert" className="rounded border border-amber-200 bg-amber-50 p-2 text-xs">{conversionTierIssues.map(issue=><p key={issue}>{issue}</p>)}</div>}
              {historyLines && historyLines.length>0 && <div className="space-y-2 border-t pt-3">
                <h4 className="font-semibold text-sm">Verify historical invoice units</h4>
                <p className="text-xs text-slate-600">Check the original invoice. Select each actual selling unit. No historical quantities are deducted again.</p>
                <div className="max-h-64 overflow-auto space-y-2">{historyLines.map(line=><div key={line.saleItemId} className="rounded border p-2 text-xs">
                  <strong>{line.invoiceNumber}</strong> · {line.status} · {String(line.date).slice(0,10)}
                  <p>Quantity: {line.quantity} · Rate: Rs. {line.sellingPrice.toFixed(2)} · Recorded U/M: {line.originalUnit||'Not recorded'}</p>
                  <select aria-label={'Verify unit for invoice '+line.invoiceNumber+' item '+line.saleItemId} className="mt-1 w-full rounded border p-2" disabled={packagingBusy||!!line.variantId||line.hasSharedSnapshot} value={historyUnits[line.saleItemId]||''} onChange={e=>setHistoryUnits(old=>({...old,[line.saleItemId]:e.target.value}))}>
                    <option value="">Select verified historical unit</option>{packaging.units.map(u=><option key={u.id} value={u.id}>{u.label} ({u.baseUnits} base units)</option>)}
                  </select>
                  {(line.variantId||line.hasSharedSnapshot)&&<p className="text-rose-700">Separate reconciliation required.</p>}
                </div>)}</div>
                <p role="status">{historyLines.filter(line=>packaging.units.some(u=>u.id===historyUnits[line.saleItemId])).length} / {historyLines.length} lines reviewed</p>
              </div>}
              {canActivatePackaging && <button type="button" disabled={packagingBusy || !historyComplete || !packagingEligibility?.pilotEnabled || !conversionPreview?.result?.eligible || conversionTierIssues.length>0 || savedPackaging!==JSON.stringify(packaging)} className="rounded border border-indigo-300 px-3 py-2 text-xs font-semibold text-indigo-700 disabled:opacity-40" onClick={convertExistingPackaging}>Confirm &amp; convert stock</button>}
            </section>}
            {packagingEligibility && <div className="rounded border p-3 text-xs" role="status">{packagingEligibility.eligible?"Product meets eligibility checks.":packagingEligibility.reasons.join(" ")}{!packagingEligibility.pilotEnabled && " Selling-unit activation is disabled by system configuration."}</div>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" disabled={packagingBusy} className="p-2" onClick={()=>void closePackaging()}>Close</button>
              {!packagingProduct.sharedStockUnits && canActivatePackaging && <><button type="button" disabled={packagingBusy || savedPackaging!==JSON.stringify(packaging)} className="border rounded p-2" onClick={checkPackaging}>Check eligibility</button><button type="button" disabled={packagingBusy || !packagingEligibility?.eligible || !packagingEligibility?.pilotEnabled || savedPackaging!==JSON.stringify(packaging)} className="border rounded p-2 disabled:opacity-40" onClick={activateSavedPackaging}>Activate shared stock</button></>}
              {packagingProduct.sharedStockUnits && canActivatePackaging && <button type="button" disabled={packagingBusy || savedPackaging===JSON.stringify(packaging)} className="rounded-lg bg-[#182a45] px-4 py-2 text-sm font-semibold text-white disabled:bg-slate-200 disabled:text-slate-600" onClick={saveActivePrices}>{packagingBusy?'Saving…':'Save prices'}</button>}
              {!packagingProduct.sharedStockUnits&&<button type="button" disabled={packagingBusy} className="bg-indigo-600 text-white rounded p-2 disabled:opacity-40" onClick={savePackaging}>{packagingBusy?'Saving…':'Save draft'}</button>}
            </div>
          </section>
        </div>, document.body
      )}

      {isCategoryModalOpen && canManageCategories && createPortal(
        <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4 z-40 animate-fade-in">
          <div role="dialog" aria-modal="true" aria-label="Add product category" className="bg-white rounded-xl shadow-2xl p-6 w-full max-w-sm max-h-[92dvh] overflow-y-auto border border-slate-200 font-sans relative">
            <button type="button" aria-label="Close product category"
              onClick={() => setIsCategoryModalOpen(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-slate-600"
            >
              <X className="w-5 h-5" />
            </button>

            <h3 className="font-heading font-medium text-slate-900 text-lg mb-4">Add Product Category</h3>

            <form onSubmit={handleCreateCategory} className="space-y-4 text-xs font-sans">
              <div>
                <label htmlFor="input-category-name" className="block text-slate-500 font-semibold mb-1">Category Name</label>
                <input id="input-category-name"
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="e.g. Fasteners"
                  className="w-full bg-slate-50 border border-slate-200 p-2 rounded focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="pt-4 border-t border-slate-100 flex gap-3">
                <button
                  type="button"
                  onClick={() => setIsCategoryModalOpen(false)}
                  className="flex-1 py-2 text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCategorySubmitting}
                  className="flex-1 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded shadow-3xs transition"
                >
                  {isCategorySubmitting ? 'Saving...' : 'Save Category'}
                </button>
              </div>
            </form>
          </div>
        </div>, document.body
      )}
    </div>
  );
}
