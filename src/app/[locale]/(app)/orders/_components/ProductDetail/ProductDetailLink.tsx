"use client";

import type { MouseEvent, ReactNode } from "react";
import { withProductDetail } from "../../_utils/productListing";
import { useOpenProductDetail } from "./ProductDetailProvider";

type ProductDetailLinkProps = {
  productId: string;
  name: string;
  storeName?: string;
  /** The list URL the modal opens over; the link's `href` is this URL with `?product=`. */
  listHref: string;
  className?: string;
  children: ReactNode;
};

/**
 * A real link to the product (`/orders?…&product=<id>`), so it can be copied, opened in a new tab
 * or reloaded. A plain click opens the modal in place instead of navigating.
 */
export default function ProductDetailLink({
  productId,
  name,
  storeName,
  listHref,
  className,
  children,
}: ProductDetailLinkProps) {
  const openProduct = useOpenProductDetail();

  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    if (!openProduct || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openProduct({ id: productId, name, storeName });
  }

  return (
    <a href={withProductDetail(listHref, productId)} onClick={handleClick} className={className}>
      {children}
    </a>
  );
}
