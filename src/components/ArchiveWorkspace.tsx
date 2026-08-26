import { getViewModeAfterSelect } from "../hooks/archivePresentation";
import type { ArchiveController } from "../hooks/useArchive";
import { ArchiveList } from "./ArchiveList";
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
  isImporting,
  isLoadingLocalArchive,
  isSyncing,
  statusLabel,
  statusTone,
  errorMessage,
  connect,
  sync,
  importTwillotLikes,
  removeItem,
}: ArchiveController) {
  const selectFromCurrentView = (item: Parameters<typeof selectItem>[0]) => {
    selectItem(item);
    setViewMode(getViewModeAfterSelect(viewMode));
  };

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
          isImporting={isImporting}
          isLoadingLocalArchive={isLoadingLocalArchive}
          isSyncing={isSyncing}
          statusLabel={statusLabel}
          statusTone={statusTone}
          viewMode={viewMode}
          sortOrder={sortOrder}
          errorMessage={errorMessage}
          onConnect={() => void connect()}
          onSync={() => void sync()}
          onImportTwillot={(file) => void importTwillotLikes(file)}
          onSortOrderChange={setSortOrder}
          onViewModeChange={setViewMode}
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
            onSelect={selectFromCurrentView}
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
            />
          ) : null}
        </div>
      </main>
    </div>
  );
}
