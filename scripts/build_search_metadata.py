"""Rebuild static search metadata from the same catalog used by checkout.

Run after changing product prices, URLs, inclusions or photographs. --check
reports stale generated blocks without changing files. Stock is deliberately
absent here: js/search-metadata.js adds it only after a successful live check.
"""
import argparse
import json
from pathlib import Path
import re
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
BASE = "https://www.toppocketfind.ca/"
SCHEMA = "https://schema.org/"
BLOCK = re.compile(r'  <script id="search-metadata" type="application/ld\+json">\n.*?\n  </script>\n', re.S)


def returns():
    return {
        "@type": "MerchantReturnPolicy", "@id": BASE + "#returns",
        "applicableCountry": "CA", "returnPolicyCountry": "CA",
        "returnPolicyCategory": SCHEMA + "MerchantReturnFiniteReturnWindow",
        "merchantReturnDays": 14, "returnMethod": SCHEMA + "ReturnByMail",
        "returnFees": SCHEMA + "ReturnFeesCustomerResponsibility",
        "customerRemorseReturnFees": SCHEMA + "ReturnFeesCustomerResponsibility",
        "itemDefectReturnFees": SCHEMA + "FreeReturn",
        "refundType": SCHEMA + "FullRefund",
        "description": "Contact us within 14 days of delivery to arrange a change-of-mind return in the same condition, with all included packaging and accessories. The buyer arranges and pays return postage. We cover necessary return postage for wrong, damaged or misdescribed items. Refunds go to the original payment method after the return is received and checked. Statutory rights are preserved.",
    }


def store():
    return {"@type": "OnlineStore", "@id": BASE + "#store",
            "name": "Top Pocket Find", "url": BASE,
            "email": "leblancri@rogers.com", "areaServed": "CA",
            "hasMerchantReturnPolicy": returns()}


def photo_urls(product):
    # Prefer photos of actual coins to printed artwork on presentation cards.
    photos = [p for p in product["images"] if p.get("kind") not in ("packaging", "presentation")]
    photos.sort(key=lambda p: (p.get("kind") != "lot-photo", p.get("kind") != "coin-detail"))
    return list(dict.fromkeys(BASE + p["src"] for p in photos))


def photo_objects(product):
    by_url = {BASE + p["src"]: p for p in product["images"]}
    return [{"@type": "ImageObject", "url": url, "contentUrl": url,
             "caption": product["title"] + " — " + by_url[url]["alt"]}
            for url in photo_urls(product)]


def product_graph(p):
    url = BASE + p["url"]
    product = {
        "@type": "Product", "@id": url + "#product", "url": url,
        "mainEntityOfPage": url, "name": p["title"], "sku": p["id"],
        "description": p["includes"] + (" Shipping included within Canada." if p.get("shippingIncluded") else "") + (" No third-party grade assigned." if p.get("grade") is None else ""),
        "image": photo_objects(p), "category": p.get("schemaCategory", "Collectible coins"),
        **({"brand": {"@type": "Brand", "name": p["mint"]}} if p.get("mint") else {}),
        "additionalProperty": [
            *([{"@type": "PropertyValue", "name": "Year", "value": p["year"]}] if p.get("year") else []),
            *([{"@type": "PropertyValue", "name": "Composition", "value": p["composition"]}] if p.get("composition") else []),
            {"@type": "PropertyValue", "name": p.get("purchaseUnitLabel", "Coins") + " per purchase quantity", "value": p["coinCount"]},
        ],
    }
    if p.get("serialNumber"):
        product["serialNumber"] = p["serialNumber"]
    if p.get("purchasable") and p.get("priceCents") is not None:
        product["offers"] = {
            "@type": "Offer", "@id": url + "#offer", "url": url,
            "price": f'{p["priceCents"] / 100:.2f}', "priceCurrency": p["currency"],
            "seller": {"@type": "OnlineStore", "@id": BASE + "#store", "name": "Top Pocket Find", "url": BASE},
            "shippingDetails": {
                "@type": "OfferShippingDetails",
                "shippingDestination": {"@type": "DefinedRegion", "addressCountry": "CA"},
                "shippingRate": {"@type": "MonetaryAmount", "value": 0, "currency": "CAD"},
                "deliveryTime": {
                    "@type": "ShippingDeliveryTime",
                    "handlingTime": {"@type": "QuantitativeValue", "minValue": 0, "maxValue": 3, "unitCode": "DAY"},
                    "businessDays": [SCHEMA + day for day in ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday")],
                },
            },
            "hasMerchantReturnPolicy": returns(),
        }
        if not p.get("shippingIncluded"):
            del product["offers"]["shippingDetails"]
    breadcrumb = {"@type": "BreadcrumbList", "@id": url + "#breadcrumbs", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "The coin collection", "item": BASE},
        {"@type": "ListItem", "position": 2, "name": p["title"], "item": url},
    ]}
    # An unpriced preview is a web page, not an Offer for a free product. Avoid
    # incomplete Product rich-result markup until the listing is ready for sale.
    if "offers" not in product:
        product = {"@type": "WebPage", "@id": url + "#webpage", "url": url,
                   "name": p["title"], "description": p["includes"] + " Coming soon; not yet available to purchase.",
                   "image": photo_objects(p)}
    return {"@context": SCHEMA, "@graph": [product, breadcrumb]}


def rendered_block(data):
    # Escape HTML delimiters so catalog text can never terminate the script tag.
    content = json.dumps(data, ensure_ascii=False, indent=2).replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return '  <script id="search-metadata" type="application/ld+json">\n' + content + '\n  </script>\n'


def collection_graph(collection, products):
    url = BASE + collection['url']
    by_id = {product['id']: product for product in products}
    members = [by_id[product_id] for product_id in collection['productIds']]
    return {'@context': SCHEMA, '@graph': [
        {'@type': 'CollectionPage', '@id': url + '#collection', 'url': url,
         'name': collection['title'], 'description': collection['subtitle'],
         'mainEntity': {'@id': url + '#items'},
         'image': {'@type': 'ImageObject', 'contentUrl': BASE + collection['coverArtwork']['src'],
                   'caption': 'Illustrative collection artwork; individual listings show the actual coins.'}},
        {'@type': 'ItemList', '@id': url + '#items', 'numberOfItems': len(members),
         'itemListElement': [{'@type': 'ListItem', 'position': index + 1,
                             'name': product['title'], 'url': BASE + product['url']}
                            for index, product in enumerate(members)]},
        {'@type': 'BreadcrumbList', '@id': url + '#breadcrumbs', 'itemListElement': [
            {'@type': 'ListItem', 'position': 1, 'name': 'The collection', 'item': BASE},
            {'@type': 'ListItem', 'position': 2, 'name': collection['title'], 'item': url}]}
    ]}


def sitemap(products, collections):
    lines = ['<?xml version="1.0" encoding="UTF-8"?>',
             '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">',
             '  <url><loc>' + BASE + '</loc></url>']
    for p in products:
        lines.append('  <url>\n    <loc>' + escape(BASE + p["url"]) + '</loc>')
        for src in dict.fromkeys(image["src"] for image in p["images"]):
            lines.append('    <image:image><image:loc>' + escape(BASE + src) + '</image:loc></image:image>')
        lines.append('  </url>')
    for collection in collections:
        lines.append('  <url><loc>' + escape(BASE + collection['url']) + '</loc></url>')
    return '\n'.join(lines) + '\n</urlset>\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    products = json.loads((ROOT / "api/coins.json").read_text())["products"]
    collections = json.loads((ROOT / "api/collections.json").read_text())["collections"]
    data = {"index.html": {"@context": SCHEMA, **store()}}
    data.update({p["url"]: product_graph(p) for p in products})
    data.update({collection['url']: collection_graph(collection, products) for collection in collections})
    stale = []
    for filename, graph in data.items():
        path = ROOT / filename
        old = path.read_text()
        block = rendered_block(graph)
        new = BLOCK.sub(lambda _: block, old) if BLOCK.search(old) else old.replace("</head>", block + "</head>", 1)
        if old != new:
            stale.append(filename)
            if not args.check:
                path.write_text(new)
    xml = sitemap(products, collections)
    if (ROOT / "sitemap.xml").read_text() != xml:
        stale.append("sitemap.xml")
        if not args.check:
            (ROOT / "sitemap.xml").write_text(xml)
    if args.check and stale:
        raise SystemExit("Stale search metadata: " + ", ".join(stale))
    print(f'{"Checked" if args.check else "Generated"} metadata for {len(data)} pages.')


if __name__ == "__main__":
    main()
