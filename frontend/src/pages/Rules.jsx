import React, { useState, useEffect, useRef, useMemo } from 'react';
import { AnimatePresence, Reorder } from 'framer-motion';
import {
  Plus,
  Trash2,
  Zap,
  Sparkles,
  RefreshCw,
  Save,
  Search,
  CheckCircle2,
  X,
  List as ListIcon,
  Pencil,
  ChevronDown,
  Check,
  Truck,
  CreditCard,
  RotateCcw,
  MapPin,
  Box,
  Weight,
  Eye,
  Copy,
  Sliders,
  Tag,
  AlertTriangle,
  CheckCheck,
  Wand2,
  DollarSign,
  Percent
} from 'lucide-react';
import { ruleService, ebayService } from '../services/api';
import { useNotification } from '../context/NotificationContext';
import Button from '../components/ui/Button';
import IconButton from '../components/ui/IconButton';
import Modal from '../components/ui/Modal';
import EmptyState from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { Badge } from '../components/ui/Badge';

// Sample market data for the AI Pricing Strategy live preview, same spirit as SAMPLE_PRODUCTS below -
// clearly illustrative numbers until real comp data is wired in, never presented as a real sale/listing.
const SAMPLE_MARKET_DATA = {
  sold_comps: { mid: 49.99, top: 64.99, bottom: 36.00, count: 245, range: 'Last 90 days' },
  active_listings: { mid: 54.99, top: 72.00, bottom: 39.99, count: 32, range: 'Currently active' }
};

/**
 * Mercari's real prepaid-label carrier rates by weight tier, same table used when actually creating
 * a Mercari listing (CreateMercariListing.jsx) - so the Free Shipping estimate here is a real Mercari
 * rate, not an arbitrary guessed dollar amount.
 */
function getMercariCarrierOptions({ lbs = 0, oz = 0, fitsShoebox = true, length = 0, width = 0, height = 0 } = {}) {
  const totalOz = (Number(lbs) || 0) * 16 + (Number(oz) || 0);
  const isLarge = !fitsShoebox && (length >= 15 || width >= 15 || height >= 15 || (length * width * height) >= 3375);

  if (isLarge) {
    return [
      { carrier: 'UPS Ground', weightText: '5 lb', price: '11.50' },
      { carrier: 'FedEx Ground', weightText: '5 lb', price: '11.50' }
    ];
  }

  const options = [];
  if (totalOz <= 4) options.push({ carrier: 'USPS Ground Advantage', weightText: '4 oz', price: '4.30' });
  else if (totalOz <= 8) options.push({ carrier: 'USPS Ground Advantage', weightText: '8 oz', price: '4.99' });
  else if (totalOz <= 12) options.push({ carrier: 'USPS Ground Advantage', weightText: '12 oz', price: '5.40' });
  else if (totalOz <= 16) options.push({ carrier: 'USPS Ground Advantage', weightText: '1 lb', price: '7.48' });
  else if (totalOz <= 32) options.push({ carrier: 'USPS Ground Advantage', weightText: '2 lb', price: '8.50' });

  if (totalOz <= 16) options.push({ carrier: 'UPS Ground Saver', weightText: '1 lb', price: '7.20' });
  else if (totalOz <= 32) options.push({ carrier: 'UPS Ground Saver', weightText: '2 lb', price: '7.97' });

  if (totalOz <= 48) options.push({ carrier: 'FedEx Ground Economy', weightText: '3 lb', price: '8.99' });

  if (totalOz <= 80) options.push({ carrier: 'UPS Ground', weightText: '5 lb', price: '11.50' });
  else options.push({ carrier: 'UPS Ground', weightText: `${Math.max(5, Math.ceil(totalOz / 16))} lb`, price: '15.00' });

  return options;
}

/** Smallest price with the requested ending that is >= the pre-ending amount - never rounds down. */
function applyPriceEnding(amount, type, customEnding) {
  if (!Number.isFinite(amount)) return 0;
  const dollars = Math.floor(amount);
  const targetCents = type === '99' ? 99
    : type === '50' ? 50
    : type === '00' ? 0
    : Math.min(99, Math.max(0, Math.round(Number(customEnding) || 0)));
  let candidate = dollars + targetCents / 100;
  if (candidate < amount - 0.0001) candidate += 1;
  return Math.round(candidate * 100) / 100;
}

// Sample datasets for real-time live preview simulation
const SAMPLE_PRODUCTS = [
  {
    id: 'pants',
    name: "Women's Corduroy Pants",
    badge: "Pants / Bottoms",
    data: {
      'Brand': 'Talbots',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Brown',
      'SEO Keywords': 'Comfort Casual',
      'Key Features': 'Comfort Stretch Waist',
      'Product Style': 'High Rise Comfort Corduroy',
      'Product Type': 'Straight Leg Pants',
      'Item Type': 'Straight Leg Pants',
      'Model / Series': 'Heritage Fit',
      'Material': 'Corduroy Cotton Blend',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Excellent',
      'Size word with Size': 'Size 12P',
      'Size': '12P'
    }
  },
  {
    id: 'shirt',
    name: "Men's Button Down Shirt",
    badge: "Shirt / Tops",
    data: {
      'Brand': 'Vineyard Vines',
      'Gender / Department': 'Mens',
      'Gender': 'Mens',
      'Color': 'Pink Blue',
      'SEO Keywords': 'Summer Performance',
      'Key Features': 'Moisture Wicking Quick Dry',
      'Product Style': 'Gingham On-The-Go',
      'Product Type': 'Button Down Shirt',
      'Item Type': 'Button Down Shirt',
      'Model / Series': 'Classic Fit',
      'Material': 'Cotton Spandex Blend',
      'Pattern': 'Gingham Check',
      'Condition': 'Pre-Owned Like New',
      'Size word with Size': 'Size M',
      'Size': 'M'
    }
  },
  {
    id: 'sneakers',
    name: "Men's Athletic Running Shoes",
    badge: "Shoes / Athletic",
    data: {
      'Brand': 'Nike',
      'Gender / Department': 'Mens',
      'Gender': 'Mens',
      'Color': 'Black White',
      'SEO Keywords': 'Athletic Running',
      'Key Features': 'Air High Performance',
      'Product Style': 'Air Max Retro',
      'Product Type': 'Sneakers',
      'Item Type': 'Running Shoes',
      'Model / Series': 'Air Max 90',
      'Material': 'Mesh Leather Upper',
      'Pattern': 'Colorblock',
      'Condition': 'New With Box',
      'Size word with Size': 'Size 10.5',
      'Size': '10.5'
    }
  },
  {
    id: 'jacket',
    name: "Women's Fleece Jacket",
    badge: "Outerwear / Jacket",
    data: {
      'Brand': 'The North Face',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Heather Gray',
      'SEO Keywords': 'Warm Outdoor Hiking',
      'Key Features': 'Full Zip Insulated Pockets',
      'Product Style': 'Osito Plush Fleece',
      'Product Type': 'Fleece Jacket',
      'Item Type': 'Zip Up Jacket',
      'Model / Series': 'Osito 2',
      'Material': 'High-Pile Silken Fleece',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Excellent',
      'Size word with Size': 'Size L',
      'Size': 'L'
    }
  },
  {
    id: 'dress',
    name: "Women's Midi Dress",
    badge: "Dresses",
    data: {
      'Brand': 'Free People',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Floral Multicolor',
      'SEO Keywords': 'Boho Summer Flowy',
      'Key Features': 'Smocked Waist Pockets',
      'Product Style': 'Boho Floral Midi',
      'Product Type': 'Midi Dress',
      'Item Type': 'A-Line Dress',
      'Model / Series': 'Sundrenched',
      'Material': 'Rayon Blend',
      'Pattern': 'Floral',
      'Condition': 'Pre-Owned Excellent',
      'Size word with Size': 'Size S',
      'Size': 'S'
    }
  },
  {
    id: 'jeans',
    name: "Men's Straight Leg Jeans",
    badge: "Denim / Jeans",
    data: {
      'Brand': "Levi's",
      'Gender / Department': 'Mens',
      'Gender': 'Mens',
      'Color': 'Medium Wash Blue',
      'SEO Keywords': 'Classic Denim Casual',
      'Key Features': 'Five Pocket Stretch',
      'Product Style': '505 Regular Fit',
      'Product Type': 'Straight Leg Jeans',
      'Item Type': 'Denim Pants',
      'Model / Series': '505',
      'Material': 'Cotton Denim',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Good',
      'Size word with Size': 'Size 34x32',
      'Size': '34x32'
    }
  },
  {
    id: 'sweater',
    name: "Women's Cardigan Sweater",
    badge: "Sweaters / Knitwear",
    data: {
      'Brand': 'J.Crew',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Cream',
      'SEO Keywords': 'Cozy Soft Knit',
      'Key Features': 'Button Front Ribbed Cuffs',
      'Product Style': 'Chunky Knit Cardigan',
      'Product Type': 'Cardigan',
      'Item Type': 'Sweater',
      'Model / Series': 'Classic',
      'Material': 'Wool Blend',
      'Pattern': 'Cable Knit',
      'Condition': 'Pre-Owned Like New',
      'Size word with Size': 'Size M',
      'Size': 'M'
    }
  },
  {
    id: 'activewear',
    name: "Women's Yoga Leggings",
    badge: "Activewear",
    data: {
      'Brand': 'Lululemon',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Black',
      'SEO Keywords': 'High Waist Squat Proof',
      'Key Features': 'Four Way Stretch Pocket',
      'Product Style': 'Align High-Rise',
      'Product Type': 'Leggings',
      'Item Type': 'Yoga Pants',
      'Model / Series': 'Align',
      'Material': 'Nulu Fabric',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Excellent',
      'Size word with Size': 'Size 6',
      'Size': '6'
    }
  },
  {
    id: 'handbag',
    name: "Women's Leather Tote Bag",
    badge: "Handbags / Purses",
    data: {
      'Brand': 'Coach',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Saddle Brown',
      'SEO Keywords': 'Designer Everyday Carry',
      'Key Features': 'Zip Top Interior Pockets',
      'Product Style': 'Signature Pebble Leather',
      'Product Type': 'Tote Bag',
      'Item Type': 'Handbag',
      'Model / Series': 'Willow',
      'Material': 'Genuine Leather',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Excellent',
      'Size word with Size': 'One Size',
      'Size': 'OS'
    }
  },
  {
    id: 'jewelry',
    name: "Women's Sterling Silver Necklace",
    badge: "Jewelry",
    data: {
      'Brand': 'Pandora',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Silver',
      'SEO Keywords': 'Dainty Everyday Gift',
      'Key Features': 'Adjustable Chain Pendant',
      'Product Style': 'Dainty Pendant',
      'Product Type': 'Necklace',
      'Item Type': 'Pendant Necklace',
      'Model / Series': 'Moments',
      'Material': 'Sterling Silver',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Like New',
      'Size word with Size': 'One Size',
      'Size': 'OS'
    }
  },
  {
    id: 'boots',
    name: "Women's Ankle Boots",
    badge: "Boots",
    data: {
      'Brand': 'Steve Madden',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Black',
      'SEO Keywords': 'Fall Winter Chic',
      'Key Features': 'Block Heel Side Zip',
      'Product Style': 'Western Ankle Bootie',
      'Product Type': 'Ankle Boots',
      'Item Type': 'Booties',
      'Model / Series': 'Rebel',
      'Material': 'Faux Leather',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Good',
      'Size word with Size': 'Size 8',
      'Size': '8'
    }
  },
  {
    id: 'kids',
    name: "Boys Graphic T-Shirt",
    badge: "Kids Clothing",
    data: {
      'Brand': 'Carter’s',
      'Gender / Department': 'Boys',
      'Gender': 'Boys',
      'Color': 'Blue',
      'SEO Keywords': 'Everyday Playwear',
      'Key Features': 'Crew Neck Short Sleeve',
      'Product Style': 'Dinosaur Graphic',
      'Product Type': 'T-Shirt',
      'Item Type': 'Graphic Tee',
      'Model / Series': 'Everyday',
      'Material': 'Cotton',
      'Pattern': 'Graphic Print',
      'Condition': 'Pre-Owned Good',
      'Size word with Size': 'Size 5T',
      'Size': '5T'
    }
  },
  {
    id: 'blazer',
    name: "Men's Blazer",
    badge: "Suits / Blazers",
    data: {
      'Brand': 'Calvin Klein',
      'Gender / Department': 'Mens',
      'Gender': 'Mens',
      'Color': 'Navy Blue',
      'SEO Keywords': 'Business Formal Office',
      'Key Features': 'Two Button Notch Lapel',
      'Product Style': 'Slim Fit Suit Jacket',
      'Product Type': 'Blazer',
      'Item Type': 'Suit Jacket',
      'Model / Series': 'Slim Fit',
      'Material': 'Wool Blend',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Excellent',
      'Size word with Size': 'Size 40R',
      'Size': '40R'
    }
  },
  {
    id: 'skirt',
    name: "Women's Pleated Skirt",
    badge: "Skirts",
    data: {
      'Brand': 'Zara',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Olive Green',
      'SEO Keywords': 'Office Casual Flowy',
      'Key Features': 'Elastic Waist Midi Length',
      'Product Style': 'Pleated Midi Skirt',
      'Product Type': 'Skirt',
      'Item Type': 'Midi Skirt',
      'Model / Series': 'Basic',
      'Material': 'Polyester',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Like New',
      'Size word with Size': 'Size M',
      'Size': 'M'
    }
  },
  {
    id: 'swimwear',
    name: "Women's One Piece Swimsuit",
    badge: "Swimwear",
    data: {
      'Brand': 'Speedo',
      'Gender / Department': 'Womens',
      'Gender': 'Womens',
      'Color': 'Black',
      'SEO Keywords': 'Athletic Pool Beach',
      'Key Features': 'Racerback Chlorine Resistant',
      'Product Style': 'Athletic One Piece',
      'Product Type': 'Swimsuit',
      'Item Type': 'One Piece',
      'Model / Series': 'Endurance',
      'Material': 'Nylon Spandex',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Good',
      'Size word with Size': 'Size 10',
      'Size': '10'
    }
  },
  {
    id: 'belt',
    name: "Men's Leather Belt",
    badge: "Accessories / Belts",
    data: {
      'Brand': 'Fossil',
      'Gender / Department': 'Mens',
      'Gender': 'Mens',
      'Color': 'Brown',
      'SEO Keywords': 'Classic Everyday Casual',
      'Key Features': 'Reversible Buckle',
      'Product Style': 'Reversible Leather Belt',
      'Product Type': 'Belt',
      'Item Type': 'Leather Belt',
      'Model / Series': 'Classic',
      'Material': 'Genuine Leather',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Good',
      'Size word with Size': 'Size 34',
      'Size': '34'
    }
  },
  {
    id: 'watch',
    name: "Men's Chronograph Watch",
    badge: "Watches",
    data: {
      'Brand': 'Fossil',
      'Gender / Department': 'Mens',
      'Gender': 'Mens',
      'Color': 'Silver',
      'SEO Keywords': 'Classic Gift Formal',
      'Key Features': 'Stainless Steel Chronograph',
      'Product Style': 'Classic Chronograph',
      'Product Type': 'Watch',
      'Item Type': 'Wrist Watch',
      'Model / Series': 'Grant',
      'Material': 'Stainless Steel',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Excellent',
      'Size word with Size': 'One Size',
      'Size': 'OS'
    }
  },
  {
    id: 'sweatpants',
    name: "Men's Sweatpants",
    badge: "Loungewear",
    data: {
      'Brand': 'Nike',
      'Gender / Department': 'Mens',
      'Gender': 'Mens',
      'Color': 'Gray',
      'SEO Keywords': 'Comfy Loungewear Casual',
      'Key Features': 'Elastic Waist Drawstring',
      'Product Style': 'Tapered Jogger',
      'Product Type': 'Sweatpants',
      'Item Type': 'Joggers',
      'Model / Series': 'Club Fleece',
      'Material': 'Cotton Blend Fleece',
      'Pattern': 'Solid',
      'Condition': 'Pre-Owned Good',
      'Size word with Size': 'Size L',
      'Size': 'L'
    }
  }
];

const ATTRIBUTE_CATEGORIES = [
  {
    category: 'Core Identity',
    fields: [
      { name: 'Brand', example: 'Talbots, Nike, Vineyard Vines' },
      { name: 'Gender / Department', example: 'Womens, Mens, Unisex' },
      { name: 'Product Type', example: 'Straight Leg Pants, Shirt, Sneakers' },
      { name: 'Model / Series', example: 'Heritage Fit, Air Max 90' }
    ]
  },
  {
    category: 'Style & Appearance',
    fields: [
      { name: 'Color', example: 'Brown, Pink Blue, Black White' },
      { name: 'Product Style', example: 'High Rise Comfort Corduroy, Gingham' },
      { name: 'Pattern', example: 'Gingham Check, Solid, Striped' },
      { name: 'Material', example: 'Corduroy Cotton, Mesh Leather' }
    ]
  },
  {
    category: 'Sizing & Condition',
    fields: [
      { name: 'Size word with Size', example: 'Size 12P, Size M, Size 10.5' },
      { name: 'Size', example: '12P, M, 10.5 (numeric/letter only)' },
      { name: 'Condition', example: 'Pre-Owned Excellent, NWT' }
    ]
  },
  {
    category: 'SEO & Highlights',
    fields: [
      { name: 'SEO Keywords', example: 'Comfort Casual, Performance, Warm' },
      { name: 'Key Features', example: 'Comfort Stretch, Moisture Wicking' }
    ]
  }
];

const PRESET_TEMPLATES = [
  {
    name: 'Best Practice Standard',
    description: 'Brand + Gender + Color + Style + Product Type + Size',
    sequence: ['Brand', 'Gender / Department', 'Color', 'Product Style', 'Product Type', 'Size word with Size']
  },
  {
    name: 'SEO & Keyword Rich',
    description: 'Brand + Gender + Color + SEO Keywords + Style + Type + Size',
    sequence: ['Brand', 'Gender / Department', 'Color', 'SEO Keywords', 'Product Style', 'Product Type', 'Size word with Size']
  },
  {
    name: 'Athletic / Model Series',
    description: 'Brand + Model + Product Type + Gender + Color + Size',
    sequence: ['Brand', 'Model / Series', 'Product Type', 'Gender / Department', 'Color', 'Size word with Size']
  },
  {
    name: 'Compact Minimal',
    description: 'Brand + Product Type + Color + Size',
    sequence: ['Brand', 'Product Type', 'Color', 'Size']
  }
];

const resolveFieldValue = (field, sampleData) => {
  if (!field) return '';
  if (sampleData[field] !== undefined) return sampleData[field];

  const lower = field.toLowerCase().trim();
  if (lower === 'brand' || lower.includes('brand')) return sampleData['Brand'] || 'Nike';
  if (lower.includes('gender') || lower.includes('department')) return sampleData['Gender / Department'] || 'Mens';
  if (lower.includes('color')) return sampleData['Color'] || 'Black';
  if (lower.includes('seo') || lower.includes('keyword')) return sampleData['SEO Keywords'] || 'Performance';
  if (lower.includes('feature')) return sampleData['Key Features'] || 'Comfort';
  if (lower.includes('style') || lower.includes('use case')) return sampleData['Product Style'] || 'Classic Fit';
  if (lower.includes('type') || lower.includes('item')) return sampleData['Product Type'] || 'Apparel';
  if (lower.includes('model') || lower.includes('series')) return sampleData['Model / Series'] || 'Pro';
  if (lower.includes('material') || lower.includes('fabric')) return sampleData['Material'] || 'Cotton';
  if (lower.includes('pattern')) return sampleData['Pattern'] || 'Solid';
  if (lower.includes('condition')) return sampleData['Condition'] || 'Pre-Owned';
  if (lower.includes('size word') || lower === 'size word with size') return sampleData['Size word with Size'] || 'Size M';
  if (lower === 'size') return sampleData['Size'] || 'M';

  // Custom static text
  return field;
};

const SearchableDropdown = ({ value, onSelect, options = [], placeholder = 'Select...', disabled = false, icon: Icon }) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target)) setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const filteredOptions = options.filter((opt) => {
    const label = String(opt?.label || '').toLowerCase();
    const q = searchTerm.toLowerCase();
    return label.includes(q);
  });

  const selectedOption = options.find(opt => opt.id === value);

  return (
    <div className="relative w-full" ref={wrapperRef}>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full h-11 px-4 bg-white border border-slate-200 rounded-xl text-left flex items-center justify-between text-sm font-bold text-slate-700 disabled:opacity-60 transition-all hover:border-indigo-300 focus:ring-2 focus:ring-indigo-500/10 shadow-sm"
      >
        <div className="flex items-center gap-2 truncate">
          {Icon && <Icon size={16} className="text-slate-400" />}
          <span className="truncate">{selectedOption?.label || placeholder}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {value && !disabled && (
            <span
              onClick={(e) => {
                e.stopPropagation();
                onSelect('');
                setSearchTerm('');
              }}
              className="p-1 hover:bg-slate-100 rounded-lg text-slate-400 hover:text-slate-600 transition-all cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </div>
      </button>

      {isOpen && !disabled && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-white border border-slate-200 rounded-2xl shadow-2xl z-[500] overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="p-3 bg-slate-50 border-b border-slate-100">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                autoFocus
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search..."
                className="w-full h-9 pl-10 pr-4 rounded-lg border border-slate-200 text-sm font-semibold outline-none focus:border-indigo-500"
              />
            </div>
          </div>
          <div className="max-h-48 overflow-y-auto">
            {filteredOptions.length > 0 ? filteredOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  onSelect(opt.id);
                  setIsOpen(false);
                  setSearchTerm('');
                }}
                className={`w-full text-left px-4 py-2.5 border-b border-slate-50 last:border-b-0 hover:bg-indigo-600 hover:text-white transition-colors ${value === opt.id ? 'bg-indigo-50 text-indigo-600' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold">{opt.label}</span>
                  {value === opt.id && <Check className="w-4 h-4" />}
                </div>
              </button>
            )) : (
              <div className="p-4 text-sm text-slate-400 text-center">No results found</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

const ToggleSwitch = ({ checked, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`relative w-10 h-6 rounded-full transition-colors shrink-0 cursor-pointer ${checked ? 'bg-indigo-600' : 'bg-slate-200'}`}
  >
    <span className={`absolute top-0.5 left-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-transform ${checked ? 'translate-x-4' : 'translate-x-0'}`} />
  </button>
);

const Rules = () => {
  const { toast, confirm } = useNotification();
  const sequenceScrollRef = useRef(null);
  const [rules, setRules] = useState([]);
  const [showRuleList, setShowRuleList] = useState(false);
  const [ruleName, setRuleName] = useState('');
  const [titleSequence, setTitleSequence] = useState([
    'Brand',
    'Gender / Department',
    'Color',
    'Product Style',
    'Product Type',
    'Size word with Size'
  ]);
  const [customFieldText, setCustomFieldText] = useState('');
  const [descriptionPrompt, setDescriptionPrompt] = useState('');
  const [descriptionTemplate, setDescriptionTemplate] = useState('');
  const [templateType, setTemplateType] = useState('default');
  const [conditionNote, setConditionNote] = useState('');
  const [selectedSampleIndex, setSelectedSampleIndex] = useState(0);
  const [copiedTitle, setCopiedTitle] = useState(false);
  
  // eBay Policy State
  const [fulfillmentPolicyId, setFulfillmentPolicyId] = useState('');
  const [paymentPolicyId, setPaymentPolicyId] = useState('');
  const [returnPolicyId, setReturnPolicyId] = useState('');
  const [locationKey, setLocationKey] = useState('');
  
  // Weight & Dimensions State
  const [packageWeight, setPackageWeight] = useState({ lbs: 0, oz: 0 });
  const [packageDimensions, setPackageDimensions] = useState({ length: 0, width: 0, height: 0 });

  // AI Pricing Strategy State
  const [priceEndingType, setPriceEndingType] = useState('99');
  const [customEnding, setCustomEnding] = useState('');
  const [marketSource, setMarketSource] = useState('sold_comps');
  const [marketPosition, setMarketPosition] = useState('mid');
  const [pricingMarketplace, setPricingMarketplace] = useState('ebay');
  const [offersEnabled, setOffersEnabled] = useState(false);
  const [offerType, setOfferType] = useState('percentage');
  const [offerValue, setOfferValue] = useState(15);
  const [freeShippingEnabled, setFreeShippingEnabled] = useState(false);
  const [estimatedShippingCost, setEstimatedShippingCost] = useState(8);
  const [mercariShippingCarrier, setMercariShippingCarrier] = useState('');
  const [promotionEnabled, setPromotionEnabled] = useState(false);
  const [promotionRate, setPromotionRate] = useState(5);

  // Mercari's real carrier rates for the package weight/dimensions already set in the Weight &
  // Dimensions section above - reused here instead of asking for the same weight twice.
  const mercariCarrierOptions = useMemo(() => getMercariCarrierOptions({
    lbs: packageWeight.lbs,
    oz: packageWeight.oz,
    fitsShoebox: !(packageDimensions.length || packageDimensions.width || packageDimensions.height),
    length: packageDimensions.length,
    width: packageDimensions.width,
    height: packageDimensions.height
  }), [packageWeight, packageDimensions]);

  // Live price preview from the sample market data above, following the exact calculation order from
  // the Pricing Rule Engine spec: base -> offer room -> shipping recovery -> promotion recovery -> ending.
  const pricePreview = useMemo(() => {
    const base = SAMPLE_MARKET_DATA[marketSource][marketPosition];
    const sourceLabel = marketSource === 'sold_comps' ? 'Sold Comps' : 'Active Listings';
    const positionLabel = marketPosition.charAt(0).toUpperCase() + marketPosition.slice(1);
    const steps = [{ label: `Base Price (${sourceLabel} - ${positionLabel})`, value: base }];

    let amount = base;
    if (offersEnabled) {
      const before = amount;
      if (offerType === 'percentage') {
        const rate = Math.min(Math.max(Number(offerValue) || 0, 0), 95) / 100;
        amount = amount / (1 - rate);
      } else {
        amount = amount + (Number(offerValue) || 0);
      }
      steps.push({ label: `Offer Room (${offerType === 'percentage' ? `${offerValue}%` : `$${offerValue}`})`, value: amount - before });
    }

    if (freeShippingEnabled) {
      const isMercari = pricingMarketplace === 'mercari';
      const selectedCarrier = isMercari ? mercariCarrierOptions.find(c => c.carrier === mercariShippingCarrier) : null;
      const cost = isMercari ? Number(selectedCarrier?.price || 0) : (Number(estimatedShippingCost) || 0);
      amount += cost;
      steps.push({ label: isMercari ? `Shipping Cost (Mercari ${selectedCarrier?.carrier || ''})` : 'Shipping Cost', value: cost });
    }

    if (promotionEnabled) {
      const before = amount;
      const rate = Math.min(Math.max(Number(promotionRate) || 0, 0), 95) / 100;
      amount = amount / (1 - rate);
      steps.push({ label: `Promotion Recovery (${promotionRate}%)`, value: amount - before });
    }

    const preEnding = amount;
    const final = applyPriceEnding(preEnding, priceEndingType, customEnding);
    return { base, steps, preEnding, final };
  }, [marketSource, marketPosition, offersEnabled, offerType, offerValue, freeShippingEnabled, estimatedShippingCost, pricingMarketplace, mercariShippingCarrier, mercariCarrierOptions, promotionEnabled, promotionRate, priceEndingType, customEnding]);

  // Keep the selected Mercari carrier valid as the package weight/dimensions (Section 5) change -
  // same auto-pick behavior as the real Mercari listing form.
  useEffect(() => {
    if (pricingMarketplace !== 'mercari' || mercariCarrierOptions.length === 0) return;
    if (!mercariCarrierOptions.some(c => c.carrier === mercariShippingCarrier)) {
      setMercariShippingCarrier(mercariCarrierOptions[0].carrier);
    }
  }, [pricingMarketplace, mercariCarrierOptions, mercariShippingCarrier]);

  const [ebayPolicies, setEbayPolicies] = useState({
    fulfillment: [],
    payment: [],
    returns: [],
    locations: []
  });

  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [isEbayConnected, setIsEbayConnected] = useState(false);

  useEffect(() => {
    fetchRules();
    checkEbayStatus();
  }, []);

  const checkEbayStatus = async () => {
    try {
      const response = await ebayService.getStatus();
      if (response.data.success && response.data.data.connected) {
        setIsEbayConnected(true);
        fetchEbayPolicies();
      }
    } catch (error) {
      console.error("Error checking eBay status:", error);
    }
  };

  const fetchEbayPolicies = async () => {
    try {
      const response = await ebayService.getPolicies();
      if (response.data.success) {
        setEbayPolicies({
          fulfillment: response.data.data.fulfillment.map(p => ({ id: p.fulfillmentPolicyId, label: p.name })),
          payment: response.data.data.payment.map(p => ({ id: p.paymentPolicyId, label: p.name })),
          returns: response.data.data.returns.map(p => ({ id: p.returnPolicyId, label: p.name })),
          locations: response.data.data.locations.map(l => ({ id: l.merchantLocationKey, label: l.name || l.merchantLocationKey }))
        });
      }
    } catch (error) {
      console.error("Error fetching eBay policies:", error);
    }
  };

  const fetchRules = async () => {
    setIsLoading(true);
    try {
      const response = await ruleService.getAll();
      if (response.data.success) {
        setRules(response.data.data);
      }
    } catch (error) {
      console.error("Error fetching rules:", error);
    } finally {
      setIsLoading(false);
    }
  };

  const addFieldToSequence = (field) => {
    if (!titleSequence.includes(field)) {
      setTitleSequence([...titleSequence, field]);
    }
  };

  const removeFieldFromSequence = (field) => {
    setTitleSequence(titleSequence.filter(f => f !== field));
  };

  // Auto-scrolls the Active Sequence row while dragging a chip near its left/right edge, so a chip
  // can still be dragged all the way to the other end even when the row is wider than the screen
  // and has its own scrollbar - otherwise the drag gesture has no way to reach past what's visible.
  const handleSequenceDragScroll = (event, info) => {
    const container = sequenceScrollRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const edge = 60;
    const maxSpeed = 16;
    const x = info.point.x;
    if (x < rect.left + edge) {
      container.scrollLeft -= maxSpeed * ((rect.left + edge - x) / edge);
    } else if (x > rect.right - edge) {
      container.scrollLeft += maxSpeed * ((x - (rect.right - edge)) / edge);
    }
  };

  const applyPreset = (preset) => {
    setTitleSequence([...preset.sequence]);
    toast.success(`Applied "${preset.name}" preset`);
  };

  const handleAddCustomField = () => {
    if (customFieldText.trim()) {
      addFieldToSequence(customFieldText.trim());
      setCustomFieldText('');
    }
  };

  const currentSample = SAMPLE_PRODUCTS[selectedSampleIndex] || SAMPLE_PRODUCTS[0];

  // Calculate live preview title and tokens
  const { previewTokens, simulatedTitle } = useMemo(() => {
    const tokens = titleSequence.map((field) => {
      const value = resolveFieldValue(field, currentSample.data);
      return { field, value };
    });

    const titleParts = tokens.map(t => t.value).filter(Boolean);
    const combined = titleParts.join(' ').replace(/\s+/g, ' ').trim();

    return {
      previewTokens: tokens,
      simulatedTitle: combined
    };
  }, [titleSequence, currentSample]);

  const handleCopyTitle = () => {
    if (!simulatedTitle) return;
    navigator.clipboard.writeText(simulatedTitle);
    setCopiedTitle(true);
    toast.success('Simulated title copied to clipboard');
    setTimeout(() => setCopiedTitle(false), 2000);
  };

  const loadDefaultTemplate = () => {
    setDescriptionTemplate(
`<div id="ds_div" class="ebay-template-container" style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 900px; margin: 20px auto; padding: 30px; border: 1px solid #e5e7eb; border-radius: 16px; background-color: #ffffff; color: #1f2937; line-height: 1.6; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1);">
    <div style="margin-bottom: 25px; border-bottom: 2px solid #4f46e5; padding-bottom: 15px;">
        <h2 style="margin: 0; color: #4f46e5; font-size: 24px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em;">{Title}</h2>
    </div>
    <div class="description-content" style="font-size: 16px;">
        <b>The Ultimate Look / Perfect Upgrade:</b> {hook}<br><br>
        <b>About the Brand:</b> {brandInfo}<br><br>
        <b>Key Features & Design:</b> {features}<br><br>
        <b>Versatility / Usage:</b> {stylingTips}<br><br>
        <b>Condition Report:</b> {conditionReport}
    </div>
    <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #f3f4f6; font-size: 13px; color: #6b7280; font-style: italic; display: flex; align-items: center; gap: 10px;">
        <div style="width: 8px; height: 8px; background-color: #4f46e5; border-radius: 50%;"></div>
        <span style="display: flex; align-items: center; gap: 6px;">
            This Listing is Created By 
            <img src="https://elister.ai/logo.png" alt="Elister.ai" style="height: 20px; width: auto; vertical-align: middle;" />
        </span>
    </div>
</div>`
    );
  };

  const handleTemplateTypeChange = (e) => {
    const val = e.target.value;
    setTemplateType(val);
    if (val === 'custom' && !descriptionTemplate.trim()) {
      setDescriptionTemplate(
`<div id="ds_div" class="ebay-template-container" style="font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; max-width: 900px; margin: 20px auto; padding: 30px; border: 1px solid #e5e7eb; border-radius: 16px; background-color: #ffffff; color: #1f2937; line-height: 1.6; box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1);">
    <div style="margin-bottom: 25px; border-bottom: 2px solid #4f46e5; padding-bottom: 15px;">
        <h2 style="margin: 0; color: #4f46e5; font-size: 24px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em;">{Title}</h2>
    </div>
    <div class="description-content" style="font-size: 16px;">
        <b>The Ultimate Look / Perfect Upgrade:</b> {hook}<br><br>
        <b>About the Brand:</b> {brandInfo}<br><br>
        <b>Key Features & Design:</b> {features}<br><br>
        <b>Versatility / Usage:</b> {stylingTips}<br><br>
        <b>Condition Report:</b> {conditionReport}
    </div>
    <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #f3f4f6; font-size: 13px; color: #6b7280; font-style: italic; display: flex; align-items: center; gap: 10px;">
        <div style="width: 8px; height: 8px; background-color: #4f46e5; border-radius: 50%;"></div>
        <span style="display: flex; align-items: center; gap: 6px;">
            This Listing is Created By 
            <img src="https://elister.ai/logo.png" alt="Elister.ai" style="height: 20px; width: auto; vertical-align: middle;" />
        </span>
    </div>
</div>`
      );
    }
  };

  const resetFields = () => {
    setRuleName('');
    setTitleSequence([
      'Brand',
      'Gender / Department',
      'Color',
      'Product Style',
      'Product Type',
      'Size word with Size'
    ]);
    setDescriptionPrompt('');
    setDescriptionTemplate('');
    setTemplateType('default');
    setConditionNote('');
    setFulfillmentPolicyId('');
    setPaymentPolicyId('');
    setReturnPolicyId('');
    setLocationKey('');
    setPackageWeight({ lbs: 0, oz: 0 });
    setPackageDimensions({ length: 0, width: 0, height: 0 });
    setPriceEndingType('99');
    setCustomEnding('');
    setMarketSource('sold_comps');
    setMarketPosition('mid');
    setPricingMarketplace('ebay');
    setOffersEnabled(false);
    setOfferType('percentage');
    setOfferValue(15);
    setFreeShippingEnabled(false);
    setEstimatedShippingCost(8);
    setMercariShippingCarrier('');
    setPromotionEnabled(false);
    setPromotionRate(5);
    setEditingId(null);
  };

  const handleEditRule = (rule) => {
    setRuleName(rule.name);
    setTitleSequence(rule.title_sequence || [
      'Brand',
      'Gender / Department',
      'Color',
      'Product Style',
      'Product Type',
      'Size word with Size'
    ]);
    setDescriptionPrompt(rule.description_prompt || '');
    setDescriptionTemplate(rule.description_template || '');
    setTemplateType(rule.description_template ? 'custom' : 'default');
    setConditionNote(rule.condition_note || '');
    setFulfillmentPolicyId(rule.fulfillmentPolicyId || '');
    setPaymentPolicyId(rule.paymentPolicyId || '');
    setReturnPolicyId(rule.returnPolicyId || '');
    setLocationKey(rule.locationKey || '');
    setPackageWeight(rule.packageWeight || { lbs: 0, oz: 0 });
    setPackageDimensions(rule.packageDimensions || { length: 0, width: 0, height: 0 });
    setPriceEndingType(rule.priceEndingType || '99');
    setCustomEnding(rule.customEnding || '');
    setMarketSource(rule.marketSource || 'sold_comps');
    setMarketPosition(rule.marketPosition || 'mid');
    setPricingMarketplace(rule.pricingMarketplace || 'ebay');
    setOffersEnabled(!!rule.offersEnabled);
    setOfferType(rule.offerType || 'percentage');
    setOfferValue(rule.offerValue ?? 15);
    setFreeShippingEnabled(!!rule.freeShippingEnabled);
    setEstimatedShippingCost(rule.estimatedShippingCost ?? 8);
    setMercariShippingCarrier(rule.mercariShippingCarrier || '');
    setPromotionEnabled(!!rule.promotionEnabled);
    setPromotionRate(rule.promotionRate ?? 5);
    setEditingId(rule._id || rule.id);
    setShowRuleList(false);
  };

  const handleDeleteRule = async (id) => {
    if (!(await confirm('Are you sure you want to delete this rule?', { title: 'Delete Rule', destructive: true }))) return;
    
    try {
      await ruleService.delete(id);
      setRules(rules.filter(r => (r._id || r.id) !== id));
      if (editingId === id) resetFields();
      toast.success('Rule deleted successfully!');
    } catch (error) {
      toast.error('Failed to delete rule');
      console.error(error);
    }
  };

  const handleSaveRule = async () => {
    if (!ruleName.trim()) {
      toast.warning('Please enter a rule name');
      return;
    }
    setIsSaving(true);
    
    const ruleData = {
      name: ruleName,
      title_sequence: titleSequence,
      description_prompt: descriptionPrompt,
      description_template: templateType === 'custom' ? descriptionTemplate : '',
      condition_note: conditionNote,
      fulfillmentPolicyId,
      paymentPolicyId,
      returnPolicyId,
      locationKey,
      packageWeight,
      packageDimensions,
      priceEndingType,
      customEnding: priceEndingType === 'custom' ? Number(customEnding) || 0 : 0,
      marketSource,
      marketPosition,
      pricingMarketplace,
      offersEnabled,
      offerType,
      offerValue: Number(offerValue) || 0,
      freeShippingEnabled,
      estimatedShippingCost: pricingMarketplace === 'mercari'
        ? Number(mercariCarrierOptions.find(c => c.carrier === mercariShippingCarrier)?.price || 0)
        : (Number(estimatedShippingCost) || 0),
      mercariShippingCarrier: pricingMarketplace === 'mercari' ? mercariShippingCarrier : '',
      promotionEnabled,
      promotionRate: Number(promotionRate) || 0
    };

    try {
      if (editingId) {
        const response = await ruleService.update(editingId, ruleData);
        if (response.data.success) {
          setRules(rules.map(r => (r._id || r.id) === editingId ? response.data.data : r));
          toast.success('Rule updated successfully!');
        }
      } else {
        const response = await ruleService.create(ruleData);
        if (response.data.success) {
          setRules([response.data.data, ...rules]);
          toast.success('Rule saved successfully!');
        }
      }
      resetFields();
    } catch (error) {
      toast.error('Failed to save rule');
      console.error(error);
    } finally {
      setIsSaving(false);
    }
  };

  const charLength = simulatedTitle.length;
  const isOverLimit = charLength > 80;
  const isNearLimit = charLength >= 70 && charLength <= 80;

  return (
    <div className="max-w-6xl mx-auto space-y-8 pb-20">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shadow-lg shadow-indigo-200">
              <Sliders size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-black text-slate-900 tracking-tight">Rule Engine & Title Builder</h1>
              <p className="text-slate-400 text-xs font-bold mt-0.5">Customize AI title sequence, templates, and marketplace policies with live previews.</p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <Button variant="outline" icon={<ListIcon size={16} />} onClick={() => setShowRuleList(true)}>
            Saved Rules ({rules.length})
          </Button>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-hidden">
        {/* Rule Name Bar */}
        <div className="p-4 sm:p-5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
          <div className="flex-1 min-w-[240px] relative">
            <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1">Rule Configuration Name</label>
            <input
              type="text"
              placeholder="e.g. Vintage Apparel & Sneakers Rule"
              className="w-full h-11 px-4 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none transition-all font-bold text-slate-700 text-sm shadow-sm"
              value={ruleName}
              onChange={(e) => setRuleName(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2.5 pt-5 sm:pt-0">
            <Button variant="outline" icon={<RefreshCw size={15} />} onClick={resetFields}>
              Reset
            </Button>
            <Button
              icon={<Save size={16} />}
              loading={isSaving}
              disabled={!ruleName.trim()}
              onClick={handleSaveRule}
            >
              {editingId ? 'Update Rule' : 'Save Rule'}
            </Button>
          </div>
        </div>

        <div className="p-5 sm:p-8 space-y-10">
          {/* Section 1: Title Construction & Live Dynamic Preview */}
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <label className="text-sm font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <Zap size={18} className="text-amber-500" /> Title Construction & Live Preview
                </label>
                <p className="text-slate-400 text-xs font-medium mt-0.5">
                  Click attributes below to add them, then drag to put them in order. See how your titles format with real product samples.
                </p>
              </div>
              <Badge variant="indigo" className="self-start sm:self-auto">Drag & Drop Enabled</Badge>
            </div>

            {/* LIVE DYNAMIC EXAMPLE PREVIEW WIDGET */}
            <div className="bg-white rounded-3xl p-6 sm:p-7 shadow-sm border border-slate-200 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-2.5 w-2.5 relative">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500"></span>
                  </span>
                  <span className="text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                    <Eye size={14} className="text-indigo-500" /> Live Simulated Title Output
                  </span>
                </div>

                {/* Sample Product Switcher - searchable dropdown over common resale categories */}
                <div className="flex items-center gap-2 w-full sm:w-64">
                  <span className="text-[10px] font-bold text-slate-400 uppercase shrink-0">Sample:</span>
                  <SearchableDropdown
                    value={SAMPLE_PRODUCTS[selectedSampleIndex]?.id}
                    onSelect={(id) => {
                      const idx = SAMPLE_PRODUCTS.findIndex(p => p.id === id);
                      if (idx >= 0) setSelectedSampleIndex(idx);
                    }}
                    options={SAMPLE_PRODUCTS.map(p => ({ id: p.id, label: p.badge }))}
                    placeholder="Select a category..."
                  />
                </div>
              </div>

              {/* Main Simulated Title Output - plain text, exactly as it would appear as a real
                  eBay/Poshmark title. The field/value breakdown lives in the Active Sequence chips
                  below instead of repeating here. */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 sm:p-5 relative group">
                {titleSequence.length === 0 ? (
                  <div className="py-4 text-center text-slate-400 text-sm font-medium italic">
                    Select attributes below to generate the live example title...
                  </div>
                ) : (
                  <div className="text-base sm:text-lg font-bold text-slate-800 tracking-tight leading-relaxed select-all">
                    {simulatedTitle}
                  </div>
                )}

                {simulatedTitle && (
                  <button
                    type="button"
                    onClick={handleCopyTitle}
                    className="absolute top-4 right-4 p-2 bg-white hover:bg-slate-100 text-slate-500 hover:text-slate-800 rounded-xl border border-slate-200 transition-all opacity-80 group-hover:opacity-100 shadow-sm"
                    title="Copy simulated title"
                  >
                    {copiedTitle ? <CheckCheck size={15} className="text-emerald-500" /> : <Copy size={15} />}
                  </button>
                )}
              </div>

              {/* Title Character Count & Marketplace Indicator */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs pt-1">
                <div className="flex items-center gap-2">
                  <span className="text-slate-400 font-medium">Character Length:</span>
                  <span className={`font-black px-2 py-0.5 rounded-md ${
                    isOverLimit
                      ? 'bg-rose-50 text-rose-600 border border-rose-200'
                      : isNearLimit
                      ? 'bg-amber-50 text-amber-600 border border-amber-200'
                      : 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                  }`}>
                    {charLength} / 80 Chars
                  </span>
                  {isOverLimit && (
                    <span className="text-rose-500 text-[11px] font-bold flex items-center gap-1">
                      <AlertTriangle size={13} /> Exceeds 80 char eBay / Poshmark limit
                    </span>
                  )}
                </div>

                <div className="text-[11px] text-slate-400 font-medium">
                  Testing with: <strong className="text-slate-600">{currentSample.name}</strong> ({currentSample.data.Brand})
                </div>
              </div>
            </div>

            {/* Drag and Drop Active Sequence Area */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-black text-slate-500 uppercase tracking-wider">
                  Active Sequence (Drag to Reorder)
                </p>
                <span className="text-[11px] text-slate-400 font-semibold">
                  {titleSequence.length} attributes active
                </span>
              </div>

              <div className="min-h-[70px] p-3 bg-slate-50/70 rounded-2xl border-2 border-dashed border-slate-200 relative">
                {titleSequence.length === 0 ? (
                  <div className="flex items-center justify-center h-full text-slate-400 text-xs font-semibold italic py-5">
                    Click any attribute button below to start assembling your title sequence...
                  </div>
                ) : (
                  /* A single row that scrolls sideways instead of wrapping onto a second line - drag
                     position stays correct no matter how many attributes are picked (wrapping onto
                     multiple rows is what broke drag positions before), and it stays compact instead
                     of growing a full row of height per attribute. Drag any chip straight to either
                     end to move it there in one motion. */
                  <Reorder.Group
                    ref={sequenceScrollRef}
                    axis="x"
                    values={titleSequence}
                    onReorder={setTitleSequence}
                    className="flex flex-nowrap gap-2 overflow-x-auto pb-1"
                  >
                    <AnimatePresence>
                      {titleSequence.map((field, idx) => (
                        <Reorder.Item
                          key={field}
                          value={field}
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          onDrag={handleSequenceDragScroll}
                          className="pl-2.5 pr-1.5 py-1.5 bg-white border border-slate-200 rounded-xl shadow-sm flex items-center gap-1.5 cursor-grab active:cursor-grabbing hover:border-indigo-400 hover:shadow-md transition-colors shrink-0"
                        >
                          <span className="w-4.5 h-4.5 rounded-full bg-slate-100 text-slate-500 text-[9px] font-black flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span className="text-xs font-black text-slate-700 whitespace-nowrap">
                            {field}
                            {previewTokens[idx]?.value && (
                              <span className="text-indigo-600 font-bold">: {previewTokens[idx].value}</span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeFieldFromSequence(field)}
                            className="p-0.5 text-slate-300 hover:text-rose-500 hover:bg-rose-50 rounded-md transition-all cursor-pointer shrink-0"
                            title="Remove from sequence"
                          >
                            <X size={13} />
                          </button>
                        </Reorder.Item>
                      ))}
                    </AnimatePresence>
                  </Reorder.Group>
                )}
              </div>
            </div>

            {/* Quick Presets */}
            <div className="space-y-2.5 pt-2">
              <div className="flex items-center gap-2">
                <Wand2 size={15} className="text-indigo-600" />
                <p className="text-xs font-black text-slate-700 uppercase tracking-wider">
                  One-Click Title Presets
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {PRESET_TEMPLATES.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    className="p-3 bg-slate-50 hover:bg-indigo-50/60 border border-slate-200 hover:border-indigo-300 rounded-xl text-left transition-all group"
                  >
                    <div className="font-bold text-xs text-slate-800 group-hover:text-indigo-600">
                      {preset.name}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-1 line-clamp-1">
                      {preset.description}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Categorized Attribute Library */}
            <div className="space-y-4 pt-4 border-t border-slate-100">
              <p className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center gap-2">
                <Tag size={15} className="text-indigo-600" />
                Add Attributes to Sequence
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {ATTRIBUTE_CATEGORIES.map((cat) => (
                  <div key={cat.category} className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
                    <div className="text-[11px] font-black text-slate-500 uppercase tracking-wider">
                      {cat.category}
                    </div>
                    <div className="space-y-2">
                      {cat.fields.map((f) => {
                        const isSelected = titleSequence.includes(f.name);
                        return (
                          <button
                            key={f.name}
                            type="button"
                            onClick={() => addFieldToSequence(f.name)}
                            disabled={isSelected}
                            className={`w-full text-left p-3 rounded-xl border text-sm font-bold transition-all flex items-center justify-between gap-2 ${
                              isSelected
                                ? 'bg-indigo-50 border-indigo-200 text-indigo-700 opacity-70 cursor-not-allowed'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-indigo-400 hover:bg-white hover:text-indigo-600 hover:shadow-sm'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="truncate">{f.name}</div>
                              <div className="text-[10px] font-normal text-slate-400 truncate mt-0.5">{f.example}</div>
                            </div>
                            <span className="shrink-0">
                              {isSelected ? <Check size={16} className="text-indigo-600" /> : <Plus size={16} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Custom Static Text / Custom Attribute */}
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <p className="text-xs font-black text-slate-700 uppercase tracking-wider">
                Add Custom Static Text / Special Tag
              </p>
              <div className="flex items-center gap-3 max-w-lg">
                <input 
                  type="text"
                  placeholder="e.g. Free Shipping, Vintage, Retro, Custom keyword..."
                  value={customFieldText}
                  onChange={(e) => setCustomFieldText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomField();
                    }
                  }}
                  className="flex-1 h-11 px-4 bg-white border border-slate-200 rounded-xl text-xs font-bold focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10 outline-none transition-all shadow-sm"
                />
                <button
                  type="button"
                  onClick={handleAddCustomField}
                  className="h-11 px-6 bg-indigo-600 text-white text-xs font-bold rounded-xl hover:bg-indigo-700 transition-all flex items-center gap-1.5 shadow-sm shrink-0"
                >
                  <Plus size={14} /> Add Tag
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-8 border-t border-slate-100">
            {/* Section 2: AI Description */}
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <label className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center">
                  <Sparkles size={16} className="mr-2 text-indigo-600" /> AI Description Prompt
                </label>
                <select
                  value={templateType}
                  onChange={handleTemplateTypeChange}
                  className="h-8 px-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-bold text-slate-600 outline-none focus:border-indigo-500 transition-all cursor-pointer shadow-sm"
                >
                  <option value="default">Default Template</option>
                  <option value="custom">Custom HTML Template</option>
                </select>
              </div>
              <textarea 
                className="w-full h-40 p-4 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none resize-none leading-relaxed text-slate-600 text-sm font-medium"
                placeholder="Instruct the AI on the tone, formatting, and key points for listing descriptions..."
                value={descriptionPrompt}
                onChange={(e) => setDescriptionPrompt(e.target.value)}
              />
            </div>

            {/* Section 3: Condition Note */}
            <div className="space-y-4">
              <label className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center">
                <RefreshCw size={16} className="mr-2 text-emerald-600" /> Default Condition Note
              </label>
              <textarea 
                className="w-full h-40 p-4 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none resize-none leading-relaxed text-slate-600 text-sm font-medium"
                placeholder="Standard condition information to be applied across listings (e.g. Excellent pre-owned condition with no stains or tears)..."
                value={conditionNote}
                onChange={(e) => setConditionNote(e.target.value)}
              />
            </div>
          </div>

          {/* HTML Description Template */}
          {templateType === 'custom' && (
            <div className="pt-6 border-t border-slate-100 space-y-4 animate-in fade-in duration-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center">
                  <Box size={16} className="mr-2 text-indigo-600" /> Custom HTML Description Template
                </label>
                <button
                  type="button"
                  onClick={loadDefaultTemplate}
                  className="self-start sm:self-auto px-3.5 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 hover:text-slate-800 text-[11px] font-bold rounded-lg transition-all flex items-center gap-1.5 shadow-sm"
                >
                  <Sparkles size={12} className="text-indigo-500" /> Load Default Template
                </button>
              </div>
              <textarea
                className="w-full h-48 p-4 border border-slate-200 rounded-2xl focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 outline-none resize-none leading-relaxed text-slate-700 text-xs font-mono"
                placeholder="Enter custom HTML description template. E.g. <b>Brand:</b> {Brand}<br><b>Size:</b> {Size}<br><br>{hook}"
                value={descriptionTemplate}
                onChange={(e) => setDescriptionTemplate(e.target.value)}
              />
              <p className="text-[11px] text-slate-400 font-medium">
                Placeholders like <code>&#123;hook&#125;</code>, <code>&#123;brandInfo&#125;</code>, <code>&#123;features&#125;</code>, <code>&#123;stylingTips&#125;</code>, <code>&#123;conditionReport&#125;</code> or attributes like <code>&#123;Brand&#125;</code>, <code>&#123;Size&#125;</code> will be populated by AI analysis.
              </p>
            </div>
          )}

          {/* Section 4: eBay Policies */}
          <div className="pt-8 border-t border-slate-100 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <label className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center">
                <CheckCircle2 size={16} className="mr-2 text-indigo-600 shrink-0" /> Default eBay Business Policies
              </label>
              {!isEbayConnected && (
                <Badge variant="danger" className="self-start sm:self-auto">
                  <X size={12} /> Connect eBay Account to select policies
                </Badge>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider ml-1">Shipping Policy</label>
                <SearchableDropdown 
                  value={fulfillmentPolicyId}
                  onSelect={setFulfillmentPolicyId}
                  options={ebayPolicies.fulfillment}
                  placeholder="Select Shipping..."
                  disabled={!isEbayConnected}
                  icon={Truck}
                />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider ml-1">Payment Policy</label>
                <SearchableDropdown 
                  value={paymentPolicyId}
                  onSelect={setPaymentPolicyId}
                  options={ebayPolicies.payment}
                  placeholder="Select Payment..."
                  disabled={!isEbayConnected}
                  icon={CreditCard}
                />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider ml-1">Return Policy</label>
                <SearchableDropdown 
                  value={returnPolicyId}
                  onSelect={setReturnPolicyId}
                  options={ebayPolicies.returns}
                  placeholder="Select Returns..."
                  disabled={!isEbayConnected}
                  icon={RotateCcw}
                />
              </div>
              <div className="space-y-2">
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider ml-1">Location</label>
                <SearchableDropdown 
                  value={locationKey}
                  onSelect={setLocationKey}
                  options={ebayPolicies.locations}
                  placeholder="Select Location..."
                  disabled={!isEbayConnected}
                  icon={MapPin}
                />
              </div>
            </div>
          </div>

          {/* Section 5: Weight & Dimensions */}
          <div className="pt-8 border-t border-slate-100 space-y-6">
            <label className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center">
              <Box size={16} className="mr-2 text-blue-500" /> Package Weight & Dimensions Defaults
            </label>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
              {/* Package Weight */}
              <div className="space-y-3">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider ml-1 flex items-center gap-2">
                   <Weight size={14} className="text-slate-300" /> Package Weight (lbs / oz)
                </p>
                <div className="flex items-center gap-3">
                  <div className="relative flex-1">
                    <input 
                      type="number"
                      className="w-full h-11 px-4 pr-12 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all shadow-sm"
                      value={packageWeight.lbs}
                      onChange={(e) => setPackageWeight({...packageWeight, lbs: Number(e.target.value)})}
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 uppercase">lbs</span>
                  </div>
                  <div className="relative flex-1">
                    <input 
                      type="number"
                      className="w-full h-11 px-4 pr-12 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all shadow-sm"
                      value={packageWeight.oz}
                      onChange={(e) => setPackageWeight({...packageWeight, oz: Number(e.target.value)})}
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 uppercase">oz</span>
                  </div>
                </div>
              </div>

              {/* Package Dimensions */}
              <div className="space-y-3">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider ml-1 flex items-center gap-2">
                   <Box size={14} className="text-slate-300" /> Package Dimensions (L x W x H)
                </p>
                <div className="flex items-center gap-3">
                  <div className="relative flex-1">
                    <input 
                      type="number"
                      className="w-full h-11 px-4 pr-10 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all shadow-sm"
                      value={packageDimensions.length}
                      onChange={(e) => setPackageDimensions({...packageDimensions, length: Number(e.target.value)})}
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 uppercase">in</span>
                  </div>
                  <span className="text-slate-300 font-bold">x</span>
                  <div className="relative flex-1">
                    <input 
                      type="number"
                      className="w-full h-11 px-4 pr-10 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all shadow-sm"
                      value={packageDimensions.width}
                      onChange={(e) => setPackageDimensions({...packageDimensions, width: Number(e.target.value)})}
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 uppercase">in</span>
                  </div>
                  <span className="text-slate-300 font-bold">x</span>
                  <div className="relative flex-1">
                    <input 
                      type="number"
                      className="w-full h-11 px-4 pr-10 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none transition-all shadow-sm"
                      value={packageDimensions.height}
                      onChange={(e) => setPackageDimensions({...packageDimensions, height: Number(e.target.value)})}
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 uppercase">in</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 6: AI Pricing Strategy */}
          <div className="pt-8 border-t border-slate-100 space-y-5">
            <div>
              <label className="text-xs font-black text-slate-700 uppercase tracking-wider flex items-center">
                <DollarSign size={16} className="mr-2 text-emerald-600 shrink-0" /> AI Pricing Strategy
              </label>
              <p className="text-[11px] font-bold text-slate-400 mt-1 ml-[26px]">Configure how eLister AI calculates the perfect price for your listings.</p>
            </div>

            {/* 1. Price Ending */}
            <div className="bg-slate-50 rounded-2xl border border-slate-100 p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">1</span>
                <div>
                  <p className="text-xs font-black text-slate-700">Price Ending Rule</p>
                  <p className="text-[10px] font-bold text-slate-400">Choose how the final price should end.</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-[30px]">
                {['99', '50', '00'].map(opt => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setPriceEndingType(opt)}
                    className={`px-4 py-2 rounded-xl text-xs font-black border transition-all cursor-pointer ${priceEndingType === opt ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-200'}`}
                  >
                    .{opt}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPriceEndingType('custom')}
                  className={`px-4 py-2 rounded-xl text-xs font-black border transition-all cursor-pointer ${priceEndingType === 'custom' ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm' : 'bg-white border-slate-200 text-slate-600 hover:border-indigo-200'}`}
                >
                  Custom
                </button>
                {priceEndingType === 'custom' && (
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">.</span>
                    <input
                      type="number"
                      min="0"
                      max="99"
                      value={customEnding}
                      onChange={(e) => setCustomEnding(e.target.value)}
                      placeholder="95"
                      className="w-20 h-9 pl-5 pr-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* 2. Market Price Strategy */}
            <div className="bg-slate-50 rounded-2xl border border-slate-100 p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">2</span>
                <div>
                  <p className="text-xs font-black text-slate-700">Market Price Strategy</p>
                  <p className="text-[10px] font-bold text-slate-400">Choose which market data to use and where to position your price.</p>
                </div>
              </div>
              <div className="pl-[30px] space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setMarketSource('sold_comps')}
                    className={`text-left p-3.5 rounded-xl border-2 transition-all cursor-pointer ${marketSource === 'sold_comps' ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-200 bg-white hover:border-indigo-200'}`}
                  >
                    <p className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                      Sold Comp Prices {marketSource === 'sold_comps' && <CheckCircle2 size={13} className="text-indigo-600" />}
                    </p>
                    <p className="text-[10px] font-bold text-slate-400 mt-0.5">Prices of similar items that have actually sold.</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMarketSource('active_listings')}
                    className={`text-left p-3.5 rounded-xl border-2 transition-all cursor-pointer ${marketSource === 'active_listings' ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-200 bg-white hover:border-indigo-200'}`}
                  >
                    <p className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                      Active Listing Prices {marketSource === 'active_listings' && <CheckCircle2 size={13} className="text-indigo-600" />}
                    </p>
                    <p className="text-[10px] font-bold text-slate-400 mt-0.5">Current asking prices of competitors.</p>
                  </button>
                </div>

                <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider ml-1">Select Pricing Position</p>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { k: 'bottom', label: 'Bottom', sub: '25th Percentile' },
                    { k: 'mid', label: 'Mid', sub: '50th Percentile' },
                    { k: 'top', label: 'Top', sub: '75th Percentile' }
                  ].map(opt => (
                    <button
                      key={opt.k}
                      type="button"
                      onClick={() => setMarketPosition(opt.k)}
                      className={`p-3 rounded-xl border-2 text-center transition-all cursor-pointer ${marketPosition === opt.k ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-200 bg-white hover:border-indigo-200'}`}
                    >
                      <p className="text-xs font-black text-slate-800">{opt.label}</p>
                      <p className="text-[9px] font-bold text-slate-400 mt-0.5">{opt.sub}</p>
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 text-[10.5px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-100 rounded-xl px-3 py-2">
                  <CheckCheck size={13} className="shrink-0" />
                  <span>
                    Sample analysis: {SAMPLE_MARKET_DATA[marketSource].count} {marketSource === 'sold_comps' ? 'sold comps' : 'active listings'} ({SAMPLE_MARKET_DATA[marketSource].range}) - Median ${SAMPLE_MARKET_DATA[marketSource].mid.toFixed(2)}
                  </span>
                </div>
              </div>
            </div>

            {/* 3. Room for Offers */}
            <div className="bg-slate-50 rounded-2xl border border-slate-100 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">3</span>
                  <div>
                    <p className="text-xs font-black text-slate-700">Room for Offers</p>
                    <p className="text-[10px] font-bold text-slate-400">Add extra margin to allow for buyer negotiations.</p>
                  </div>
                </div>
                <ToggleSwitch checked={offersEnabled} onChange={setOffersEnabled} />
              </div>
              {offersEnabled && (
                <div className="pl-[30px] flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-xl p-1">
                    <button
                      type="button"
                      onClick={() => setOfferType('percentage')}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${offerType === 'percentage' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
                    >
                      Percentage
                    </button>
                    <button
                      type="button"
                      onClick={() => setOfferType('fixed')}
                      className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all cursor-pointer ${offerType === 'fixed' ? 'bg-indigo-600 text-white' : 'text-slate-500'}`}
                    >
                      Fixed Amount
                    </button>
                  </div>
                  <div className="relative">
                    {offerType === 'fixed' && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">$</span>}
                    <input
                      type="number"
                      min="0"
                      value={offerValue}
                      onChange={(e) => setOfferValue(e.target.value)}
                      className={`w-28 h-9 pr-7 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none ${offerType === 'fixed' ? 'pl-6' : 'pl-3'}`}
                    />
                    {offerType === 'percentage' && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">%</span>}
                  </div>
                </div>
              )}
            </div>

            {/* 4. Free Shipping */}
            <div className="bg-slate-50 rounded-2xl border border-slate-100 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">4</span>
                  <div>
                    <p className="text-xs font-black text-slate-700">Free Shipping</p>
                    <p className="text-[10px] font-bold text-slate-400">Include shipping cost in the price for the selected marketplace.</p>
                  </div>
                </div>
                <ToggleSwitch checked={freeShippingEnabled} onChange={setFreeShippingEnabled} />
              </div>
              {freeShippingEnabled && (
                <div className="pl-[30px] flex flex-wrap items-end gap-3">
                  <div className="space-y-1.5">
                    <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider ml-1">Marketplace</label>
                    <div className="relative">
                      <Truck size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                      <select
                        value={pricingMarketplace}
                        onChange={(e) => setPricingMarketplace(e.target.value)}
                        className="h-9 pl-8 pr-8 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none appearance-none cursor-pointer"
                      >
                        <option value="ebay">eBay</option>
                        <option value="poshmark">Poshmark</option>
                        <option value="mercari">Mercari</option>
                        <option value="etsy">Etsy</option>
                      </select>
                      <ChevronDown size={13} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    </div>
                  </div>
                  {pricingMarketplace === 'mercari' ? (
                    <div className="space-y-1.5 w-full">
                      <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider ml-1">
                        Mercari Shipping Rate (from Package Weight & Dimensions above)
                      </label>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {mercariCarrierOptions.map(opt => (
                          <button
                            key={opt.carrier}
                            type="button"
                            onClick={() => setMercariShippingCarrier(opt.carrier)}
                            className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${mercariShippingCarrier === opt.carrier ? 'border-indigo-500 bg-indigo-50/60' : 'border-slate-200 bg-white hover:border-indigo-200'}`}
                          >
                            <p className="text-[11px] font-black text-slate-800 leading-tight">{opt.carrier}</p>
                            <div className="flex items-center justify-between mt-1">
                              <span className="text-[9px] font-bold text-slate-400 uppercase">Up to {opt.weightText}</span>
                              <span className="text-xs font-extrabold text-slate-800">${opt.price}</span>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider ml-1">Estimated Shipping Cost</label>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400">$</span>
                        <input
                          type="number"
                          min="0"
                          value={estimatedShippingCost}
                          onChange={(e) => setEstimatedShippingCost(e.target.value)}
                          className="w-28 h-9 pl-6 pr-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 5. Cover Promotion Charges */}
            <div className="bg-slate-50 rounded-2xl border border-slate-100 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-indigo-600 text-white text-[10px] font-black flex items-center justify-center shrink-0">5</span>
                  <div>
                    <p className="text-xs font-black text-slate-700">Cover Promotion Charges</p>
                    <p className="text-[10px] font-bold text-slate-400">Recover the cost of promoted listings.</p>
                  </div>
                </div>
                <ToggleSwitch checked={promotionEnabled} onChange={setPromotionEnabled} />
              </div>
              {promotionEnabled && (
                <div className="pl-[30px] space-y-1.5">
                  <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider ml-1">Promotion Rate</label>
                  <div className="relative w-28">
                    <Percent size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="number"
                      min="0"
                      max="95"
                      value={promotionRate}
                      onChange={(e) => setPromotionRate(e.target.value)}
                      className="w-full h-9 pl-8 pr-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:ring-2 focus:ring-indigo-500/10 focus:border-indigo-500 outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* AI Price Preview */}
            <div className="bg-gradient-to-br from-indigo-600 to-violet-600 rounded-2xl p-5 text-white space-y-3 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-black uppercase tracking-wider text-indigo-100">AI Price Preview (sample)</p>
                <span className="flex items-center gap-1.5 text-[10px] font-black text-indigo-100">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> Live Preview
                </span>
              </div>
              <p className="text-3xl font-black">${pricePreview.final.toFixed(2)}</p>
              <div className="space-y-1 pt-2 border-t border-white/15">
                {pricePreview.steps.map((s, i) => (
                  <div key={i} className="flex justify-between text-[11px] font-bold text-indigo-100">
                    <span>{s.label}</span>
                    <span>${s.value.toFixed(2)}</span>
                  </div>
                ))}
                <div className="flex justify-between text-[11px] font-black text-white pt-1.5 mt-1 border-t border-white/15">
                  <span>Pre-Ending Price</span>
                  <span>${pricePreview.preEnding.toFixed(2)}</span>
                </div>
              </div>
              <p className="text-[10px] font-bold text-indigo-100/80 pt-1">Calculated from sample market data shown above - real comps will populate once connected.</p>
            </div>
          </div>

          {/* Final Actions */}
          <div className="flex justify-end pt-6 border-t border-slate-100 gap-3">
            <Button
              size="lg"
              icon={<Save size={18} />}
              loading={isSaving}
              disabled={!ruleName.trim()}
              onClick={handleSaveRule}
            >
              {editingId ? 'Update Rule' : 'Save Rule'}
            </Button>
          </div>
        </div>
      </div>

      {/* Rule List Modal */}
      <Modal open={showRuleList} onClose={() => setShowRuleList(false)} size="lg" showCloseButton>
        <div className="flex flex-col max-h-[80vh]">
          <div className="p-6 border-b border-slate-100">
            <h3 className="text-lg font-black text-slate-900">Saved Rules</h3>
            <p className="text-[11px] font-bold text-slate-400 mt-0.5">Switch between your saved AI listing templates</p>
          </div>
          <div className="p-6 overflow-y-auto flex-1 space-y-3">
            {isLoading ? (
              <LoadingState label="Loading rules..." />
            ) : rules.length === 0 ? (
              <EmptyState
                icon={<ListIcon size={20} />}
                title="No rules created yet"
                description="Build your first AI listing rule using the form on the left."
              />
            ) : (
              rules.map(rule => (
                <div key={rule._id || rule.id} className="p-4 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between gap-3 group hover:border-indigo-200 transition-all">
                  <div className="min-w-0">
                    <h4 className="font-black text-slate-900 text-sm truncate">{rule.name}</h4>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {rule.title_sequence?.map(f => (
                        <span key={f} className="text-[10px] font-bold text-indigo-600 bg-indigo-50/80 px-2 py-0.5 rounded-md">
                          {f}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <IconButton aria-label="Edit rule" onClick={() => handleEditRule(rule)}>
                      <Pencil size={16} />
                    </IconButton>
                    <IconButton aria-label="Delete rule" variant="danger" onClick={() => handleDeleteRule(rule._id || rule.id)}>
                      <Trash2 size={16} />
                    </IconButton>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default Rules;
