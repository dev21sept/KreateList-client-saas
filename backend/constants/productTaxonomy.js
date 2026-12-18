// The spec's 8 initial required product groups (section 4.1). Each group carries keyword/category
// signals used by productClassificationService's deterministic matcher before it falls back to AI.
// Expandable later (Kids, Accessories, Bags, Jewelry, Electronics, Collectibles, Home, etc.) - adding
// a group here is the only change needed, nothing else hardcodes this list.
const PRODUCT_TAXONOMY = [
  {
    department: "Men's",
    group: "Men's Top",
    subgroups: ['T-Shirts', 'Shirts', 'Polos', 'Jackets', 'Sweaters', 'Hoodies'],
    genderSignals: ['men', 'mens', "men's", 'male'],
    typeSignals: ['t-shirt', 'tshirt', 'tee', 'shirt', 'polo', 'jacket', 'sweater', 'hoodie', 'sweatshirt', 'coat', 'blazer', 'vest']
  },
  {
    department: "Men's",
    group: "Men's Bottom",
    subgroups: ['Jeans', 'Trousers', 'Pants', 'Shorts'],
    genderSignals: ['men', 'mens', "men's", 'male'],
    typeSignals: ['jeans', 'trouser', 'pants', 'shorts', 'chino', 'slacks', 'joggers', 'sweatpants']
  },
  {
    department: "Men's",
    group: "Men's Shoes",
    subgroups: ['Sneakers', 'Boots', 'Dress Shoes', 'Loafers', 'Sandals'],
    genderSignals: ['men', 'mens', "men's", 'male'],
    typeSignals: ['sneaker', 'boot', 'dress shoe', 'loafer', 'sandal', 'shoe', 'oxford', 'cleat']
  },
  {
    department: "Women's",
    group: "Women's Top",
    subgroups: ['Blouses', 'Shirts', 'Tops', 'Sweaters', 'Jackets'],
    genderSignals: ['women', 'womens', "women's", 'female', 'ladies'],
    typeSignals: ['blouse', 'top', 'shirt', 'sweater', 'jacket', 'cardigan', 'tank', 'camisole', 'tunic']
  },
  {
    department: "Women's",
    group: "Women's Bottom",
    subgroups: ['Pants', 'Shorts', 'Skirts', 'Leggings'],
    genderSignals: ['women', 'womens', "women's", 'female', 'ladies'],
    typeSignals: ['pants', 'shorts', 'skirt', 'legging', 'trouser', 'capri']
  },
  {
    department: "Women's",
    group: "Women's Shoes",
    subgroups: ['Heels', 'Boots', 'Sneakers', 'Flats', 'Sandals'],
    genderSignals: ['women', 'womens', "women's", 'female', 'ladies'],
    typeSignals: ['heel', 'boot', 'sneaker', 'flat', 'sandal', 'pump', 'wedge', 'shoe']
  },
  {
    department: "Women's",
    group: "Women's Dress",
    subgroups: ['Maxi', 'Midi', 'Mini', 'Formal', 'Casual Dresses'],
    genderSignals: ['women', 'womens', "women's", 'female', 'ladies'],
    typeSignals: ['dress', 'gown', 'maxi dress', 'midi dress', 'mini dress']
  },
  {
    department: "Women's",
    group: "Women's Jeans",
    subgroups: ['Skinny', 'Straight-Leg', 'Bootcut', 'Wide-Leg', 'Flare Jeans'],
    genderSignals: ['women', 'womens', "women's", 'female', 'ladies'],
    typeSignals: ['jeans', 'denim', 'skinny jean', 'bootcut', 'flare jean']
  }
];

const UNCLASSIFIED = { department: 'Unclassified', group: 'Unclassified / Review', subgroups: [] };

module.exports = { PRODUCT_TAXONOMY, UNCLASSIFIED };
