import type { ArchiveController } from "../hooks/useArchive";
import { ArchiveList } from "./ArchiveList";
import { FilterBar } from "./FilterBar";
import { DetailPanel } from "./DetailPanel";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";

export function ArchiveWorkspace({
  category,
  setCategory,
  viewMode,
  setViewMode,
  sortOrder,
  setSortOrder,
  filters,
  setDateRange,
  setAuthorFilter,
  setSearch,
  authorName,
  visibleCount,
  items,
  currentPage,
  totalPages,
  hasPreviousPage,
  hasNextPage,
  previousPage,
  nextPage,
  selectedItem,
  selectItem,
  detailOpen,
  closeDetail,
  counts,
  profile,
  canBrowseLocally,
  connected,
  isExtension,
  isConnecting,
  isLoadingLocalArchive,
  isSyncing,
  statusLabel,
  statusTone,
  errorMessage,
  connect,
  sync,
  removeItem,
}: ArchiveController) {
  return (
    <div className="app-shell">
      <Sidebar
        category={category}
        counts={counts}
        connected={connected}
        isExtension={isExtension}
        profileHandle={profile?.handle}
        onCategoryChange={setCategory}
      />

      <main className="workspace">
        <TopBar
          category={category}
          connected={connected}
          isConnecting={isConnecting}
          isLoadingLocalArchive={isLoadingLocalArchive}
          isSyncing={isSyncing}
          statusLabel={statusLabel}
          statusTone={statusTone}
          viewMode={viewMode}
          sortOrder={sortOrder}
          errorMessage={errorMessage}
          onConnect={() => void connect()}
          onSync={() => void sync()}
          search={filters.search ?? ""}
          onSearchChange={setSearch}
          dateRange={filters.range ?? "all"}
          onDateRangeChange={setDateRange}
          onSortOrderChange={setSortOrder}
          onViewModeChange={setViewMode}
        />

        <FilterBar
          filters={filters}
          authorName={authorName}
          visibleCount={visibleCount}
          onClearAuthor={() => setAuthorFilter(null)}
          onClearRange={() => setDateRange("all")}
          onClearSearch={() => setSearch("")}
        />
        <div className={`workspace__body workspace__body--${viewMode}`}>
          <ArchiveList
            category={category}
            items={items}
            currentPage={currentPage}
            totalPages={totalPages}
            hasPreviousPage={hasPreviousPage}
            hasNextPage={hasNextPage}
            selectedItem={selectedItem}
            viewMode={viewMode}
            isLoadingLocalArchive={isLoadingLocalArchive}
            canBrowseLocally={canBrowseLocally}
            connected={connected}
            isExtension={isExtension}
            isSyncing={isSyncing}
            onSelect={selectItem}
            onPreviousPage={previousPage}
            onNextPage={nextPage}
            onConnect={() => void connect()}
            onSync={() => void sync()}
          />
          {viewMode === "preview" ? (
            <DetailPanel
              item={selectedItem}
              open={detailOpen}
              onClose={closeDetail}
              onRemove={removeItem}
              onFilterByAuthor={setAuthorFilter}
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}
