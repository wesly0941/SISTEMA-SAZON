import React, { useState, useEffect } from 'react';
import { Utensils } from 'lucide-react';
import { DEFAULT_DISH_IMAGE } from '../../utils/format';
import { fetchDishPhoto, getCachedDishPhoto } from '../../lib/dishPhotos';

interface DishThumbnailProps {
  dishId?: number;
  src?: string | null;
  alt: string;
  sizeClass?: string;
  onClick?: (resolvedSrc: string) => void;
}

export const DishThumbnail: React.FC<DishThumbnailProps> = ({
  dishId,
  src,
  alt,
  sizeClass = 'h-11 w-11',
  onClick,
}) => {
  const initialSrc =
    src || (dishId !== undefined ? getCachedDishPhoto(dishId) : undefined) || '';
  const [imgSrc, setImgSrc] = useState<string>(initialSrc);
  const [loading, setLoading] = useState<boolean>(!initialSrc && dishId !== undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);

    if (src) {
      setImgSrc(src);
      setLoading(false);
      return;
    }

    if (dishId !== undefined) {
      const cached = getCachedDishPhoto(dishId);
      if (cached !== undefined) {
        setImgSrc(cached || DEFAULT_DISH_IMAGE);
        setLoading(false);
        return;
      }

      setLoading(true);
      void fetchDishPhoto(dishId).then((url) => {
        if (!active) return;
        setImgSrc(url || DEFAULT_DISH_IMAGE);
        setLoading(false);
      });
    } else {
      setImgSrc(DEFAULT_DISH_IMAGE);
      setLoading(false);
    }

    return () => {
      active = false;
    };
  }, [src, dishId]);

  const handleClick = onClick
    ? () => onClick(imgSrc || DEFAULT_DISH_IMAGE)
    : undefined;

  if (loading) {
    return (
      <div
        className={`${sizeClass} shrink-0 rounded-lg border border-slate-200 bg-slate-100 animate-pulse`}
        aria-label={`Cargando fotografía de ${alt}`}
      />
    );
  }

  if (failed) {
    return (
      <div
        onClick={handleClick}
        className={`${sizeClass} shrink-0 rounded-lg border border-slate-200 bg-slate-100 flex items-center justify-center text-slate-400 ${
          handleClick ? 'cursor-pointer hover:border-[#8B1E3F]' : ''
        }`}
        title={alt}
      >
        <Utensils className="h-4 w-4" />
      </div>
    );
  }

  return (
    <img
      src={imgSrc || DEFAULT_DISH_IMAGE}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => {
        if (imgSrc !== DEFAULT_DISH_IMAGE) {
          setImgSrc(DEFAULT_DISH_IMAGE);
        } else {
          setFailed(true);
        }
      }}
      onClick={handleClick}
      className={`${sizeClass} shrink-0 rounded-lg border border-slate-200 object-cover bg-slate-100 transition-transform duration-150 ${
        handleClick ? 'cursor-pointer hover:scale-105' : ''
      }`}
    />
  );
};
