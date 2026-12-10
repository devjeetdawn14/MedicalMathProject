% Medical Math — read-only matRad resource inventory.
% This script inspects installed base-data and biological model metadata only.
% It does not modify machine files, tissue parameters, or planning settings.

matRad_cfg = matRad_rc();

inventory = struct();
inventory.generatedAt = datestr(now, 30);
inventory.matRadRoot = char(matRad_cfg.matRadSrcRoot);
inventory.runtime = struct();
inventory.runtime.matRadVersion = '3.2.3 expected by Medical Math';
inventory.runtime.radiationModeEnabledInMedicalMath = 'photons';
inventory.runtime.machineEnabledInMedicalMath = 'Generic';
inventory.runtime.optimizerEnabledInMedicalMath = 'IPOPT';
inventory.runtime.optimizationQuantityEnabledInMedicalMath = 'physicalDose';

inventory.physicalBaseData = struct();
inventory.physicalBaseData.availableMachineFiles = {};
inventory.physicalBaseData.machineFileCount = 0;
inventory.physicalBaseData.genericPhotonMachineLoaded = false;
inventory.physicalBaseData.genericPhotonMachineFile = 'photons_Generic.mat';
inventory.physicalBaseData.genericPhotonDataFields = {};
inventory.physicalBaseData.genericHasAlphaX = false;
inventory.physicalBaseData.genericHasBetaX = false;
inventory.physicalBaseData.genericLoadError = '';

try
    baseDataDirectory = fullfile(char(matRad_cfg.matRadSrcRoot), 'basedata');
    modalityPrefixes = {'photons', 'protons', 'carbon', 'helium'};
    machineEntries = {};

    for modalityIndex = 1:numel(modalityPrefixes)
        prefix = modalityPrefixes{modalityIndex};
        files = dir(fullfile(baseDataDirectory, [prefix '_*.mat']));
        for fileIndex = 1:numel(files)
            entry = struct();
            entry.modality = prefix;
            entry.file = files(fileIndex).name;
            entry.bytes = double(files(fileIndex).bytes);
            machineEntries{end + 1} = entry;
        end
    end

    inventory.physicalBaseData.availableMachineFiles = machineEntries;
    inventory.physicalBaseData.machineFileCount = numel(machineEntries);
catch ME
    inventory.physicalBaseData.inventoryError = ME.message;
end

try
    genericMachine = matRad_loadMachine(struct( ...
        'radiationMode', 'photons', ...
        'machine', 'Generic'));

    inventory.physicalBaseData.genericPhotonMachineLoaded = true;

    if isstruct(genericMachine) && isfield(genericMachine, 'data') && ...
            isstruct(genericMachine.data) && ~isempty(genericMachine.data)
        genericFields = fieldnames(genericMachine.data(1));
        inventory.physicalBaseData.genericPhotonDataFields = genericFields(:)';
        inventory.physicalBaseData.genericHasAlphaX = isfield(genericMachine.data, 'alphaX');
        inventory.physicalBaseData.genericHasBetaX = isfield(genericMachine.data, 'betaX');
    end
catch ME
    inventory.physicalBaseData.genericLoadError = ME.message;
end

inventory.biologicalModelRegistry = struct();
inventory.biologicalModelRegistry.available = false;
inventory.biologicalModelRegistry.models = {};
inventory.biologicalModelRegistry.note = ...
    'Registry metadata only. Medical Math does not enable biological dose calculation or biological optimization.';

try
    biologicalClasses = matRad_BiologicalModel.getAvailableModels();
    modelEntries = {};

    for modelIndex = 1:numel(biologicalClasses)
        modelInstance = biologicalClasses(modelIndex).handle();

        modelEntry = struct();
        modelEntry.name = char(modelInstance.model);
        modelEntry.className = char(biologicalClasses(modelIndex).className);
        modelEntry.possibleRadiationModes = modelInstance.possibleRadiationModes;
        modelEntry.requiredQuantities = modelInstance.requiredQuantities;
        modelEntry.defaultReportQuantity = char(modelInstance.defaultReportQuantity);

        modelEntries{end + 1} = modelEntry;
    end

    inventory.biologicalModelRegistry.available = true;
    inventory.biologicalModelRegistry.models = modelEntries;
catch ME
    inventory.biologicalModelRegistry.error = ME.message;
end

jsonText = jsonencode(inventory);
fprintf('\nMEDICALMATH_RESOURCES_JSON:%s\n', jsonText);
fflush(stdout);
