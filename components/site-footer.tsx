"use client"

import HalftoneWordmarkFooter, { FooterColumn } from "@/components/ui/halftone-wordmark-footer"

// Твои колонки со ссылками
const BRAND_COLUMNS: FooterColumn[] = [
  {
    title: "Навигация",
    links: [
      { label: "Главная", href: "/" },
      { label: "Проекты", href: "/projects" },
      { label: "Услуги", href: "/services" },
      { label: "О компании", href: "/about" },
    ],
  },
  {
    title: "Соцсети",
    links: [
      { label: "Telegram", href: "https://t.me/your_channel" },
      { label: "GitHub", href: "https://github.com/your_org" },
      { label: "VKontakte", href: "https://vk.com/your_page" },
    ],
  },
  {
    title: "Контакты",
    links: [
      { label: "info@mybrand.ru", href: "mailto:info@mybrand.ru" },
      { label: "+7 (999) 000-00-00", href: "tel:+79990000000" },
    ],
  },
]

export default function SiteFooter() {
  return (
    <div className="w-full">
      <HalftoneWordmarkFooter
        // Надпись точками внизу (пиши маленькими буквами для лучшего вида)
        wordmark="mybrand"
        // Название бренда в левом углу
        label="Мой Бренд"
        // Копирайт
        meta={`© ${new Date().getFullYear()} · Все права защищены`}
        // Колонки со ссылками
        columns={BRAND_COLUMNS}
        // Пресет цвета: "night" (темный) | "paper" (светлый) | "ember" (огненный) | "cobalt" (синий)
        preset="night"
        // Высота футера
        height="540px"
      />
    </div>
  )
}
